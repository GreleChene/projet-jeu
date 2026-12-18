'use strict';
/*
 * Bastion (onglet « Bastion ») : défense de tour solo sur une carte en cases générée au hasard (shared/bastion.js).
 *   - une partie coûte GD.bastionPrice(zone) Grêlons (75 / 100 / 125 selon la zone, gardé dans run.price) ; atteindre la
 *     manche 30 (survivre aux 29 premières) en rend la moitié (GD.bastionRefund) ;
 *     survivre à la manche 30 = victoire (la zone suivante se débloque), puis mode infini au choix ;
 *   - la page joue : elle envoie ses actions de construction au fil de l'eau (le serveur applique les mêmes, dans le même
 *     ordre), lance la vague, envoie les capacités utilisées (avec leur instant) puis demande la fin de la vague :
 *     le serveur REJOUE la vague entière à partir de son propre état — son résultat fait foi ;
 *   - une vague ne peut pas se terminer plus vite que la vitesse ×3 ne le permet (temps réel écoulé) ;
 *   - récompenses : XP (manches gagnées, versée en fin de partie), plans (chaque gardien lâche des plans de SA zone, tirés au
 *     hasard parmi ceux qui ne sont pas encore trouvés : jamais de doublon ; +1 à la première victoire dans une zone),
 *     œufs de familier (15 % à chaque manche de gardien). Aucune ressource des expéditions.
 *   - défi du jour (server/daily.js) : gratuit, une fois par jour ; même zone, même carte et même arsenal (bâtiments et
 *     spécialisations imposés, GD.dailyBastionRules) pour tout le monde, avec une contrainte et des vagues du jour (→ G.rules) ;
 *     score = manche survécue (classement du jour) ; l'XP et les Runes 🔷 des manches (ni plans, ni œufs, ni glaçons, ni remboursement) ; ne compte ni pour les records ni pour les zones débloquées.
 *   - méta-progression : chaque manche survécue rapporte des Runes 🔷 (GD.bastionRunes : gardiens et victoire en plus, × la zone),
 *     versées tout de suite ; elles achètent des améliorations permanentes (buyMeta, B.META), figées au début de chaque partie (G.meta).
 * État : u.bastion = { run, best (meilleure manche survécue par zone), wins, unlocked (plans trouvés), games, runes (solde),
 *   runesTotal (Runes gagnées depuis le début), meta (niveau de chaque amélioration) }.
 */
const GD = require('../shared/constants');
const BS = require('../shared/bastion');
const pets = require('./pets');
const ach = require('./achievements');
const AC = require('./anticheat');
const daily = require('./daily');
const B = GD.BASTION;
const MAX_SPEED = Math.max(...B.SPEEDS);

class BastionError extends Error {}
const fail = (msg) => { throw new BastionError(msg); };

function ensure(u) {
  u.bastion ||= {};
  const S = u.bastion;
  S.best ||= {}; S.wins ||= {}; S.bossPlans ||= {}; // plans déjà donnés par chaque gardien ('zone:index')
  if (!Array.isArray(S.unlocked)) S.unlocked = [];
  S.unlocked = S.unlocked.filter((k, i, a) => GD.bastionPlanZone(k) && a.indexOf(k) === i);
  S.games ||= 0;
  S.runes ||= 0; S.runesTotal ||= 0; S.meta ||= {};
  // anciens plans « à dépenser » : convertis en plans trouvés (dans l'ordre des zones)
  if (S.plans > 0) { for (const z of Object.keys(B.ZONES)) S.plans -= dropPlans(S, z, S.plans, Math.random).length; S.plans = 0; }
  delete S.plans; delete S.plansTotal;
  if (S.run === undefined) S.run = null;
  // partie commencée avant le rééquilibrage : convertie sur place (spécialisation = niveau 4, PV de la tour principale)
  if (S.run && S.run.G && !S.run.over) BS.upgradeState(S.run.G);
  return S;
}
const zoneOpen = (S, zone) => { const Z = B.ZONES[zone]; return !!Z && (!Z.unlock || (S.wins[Z.unlock] || 0) > 0); };
const live = (S) => (S.run && !S.run.over ? S.run : null);

// Plans d'une zone encore à trouver : jamais un plan déjà trouvé ; une spécialisation seulement si son bâtiment est disponible
function planCandidates(S, zone) {
  return GD.bastionPlanKeys(zone).filter((k) => {
    if (S.unlocked.includes(k)) return false;
    const [t, sp] = k.split('/');
    return !sp || !B.BUILDINGS[t].plan || S.unlocked.includes(t);
  });
}
// Tire n plans de la zone (au hasard, sans doublon) ; renvoie les clés trouvées
function dropPlans(S, zone, n, rnd) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const cand = planCandidates(S, zone);
    if (!cand.length) break;
    const k = cand[Math.floor(rnd() * cand.length)];
    S.unlocked.push(k); out.push(k);
  }
  return out;
}
// plans trouvés pendant une partie : gardés dans la collection (S.unlocked, par dropPlans) mais utilisables
// seulement à partir de la partie suivante (l'état de la partie en cours, G.unlocked, ne change pas)
function grantPlans(u, S, run, keys) {
  for (const k of keys) {
    run.found.push(k);
    log(run, `📜 Plan trouvé : ${GD.bastionPlanName(k)} (utilisable dès la prochaine partie)`);
  }
  if (keys.length) ach.add(u, 'bastionPlans', keys.length);
}

// opts.daily : défi du jour (définition GD.dailyDef(jour).bastion + jour) — zone, carte, plans et contrainte imposés, gratuit
function start(u, zone, opts = {}) {
  const now = opts.now || Date.now(), rnd = opts.rnd || Math.random, D = opts.daily || null;
  const S = ensure(u);
  if (D) zone = D.zone;
  if (!B.ZONES[zone]) fail('Zone inconnue');
  if (!D && !zoneOpen(S, zone)) fail(`Gagne d’abord une partie dans la zone « ${B.ZONES[B.ZONES[zone].unlock].name} »`);
  if (live(S)) fail(D ? 'Termine ou abandonne d’abord ta partie de Bastion en cours' : 'Une partie est déjà en cours : reprends-la ou abandonne-la');
  const price = D ? 0 : GD.bastionPrice(zone);
  if ((u.gold || 0) < price) fail(`Il faut ${price} Grêlons pour lancer une partie dans la zone « ${B.ZONES[zone].name} »`);
  u.gold -= price;
  const seed = D ? D.seed : Math.floor(rnd() * 2147483647) >>> 0, rule = D ? GD.dailyRule(D.rule) : null, wv = D ? GD.dailyWave(D.wave) : null;
  // défi du jour : l'arsenal du jour (mêmes bâtiments et spécialisations pour tous) remplace les plans du joueur
  const DR = D ? GD.dailyBastionRules(D) : null;
  // améliorations de la méta-progression : figées pour toute la partie (jamais au défi du jour, le même pour tous)
  const G = D ? BS.newGame(zone, seed, DR.plans, DR.rules) : BS.newGame(zone, seed, S.unlocked, null, S.meta);
  S.run = { v: 2, zone, price, G, nops: 0, abil: [], launchAt: 0, startedAt: now, xp: 0, xpMul: GD.SOLO_XP, runes: 0, found: [], eggs: 0, refunded: false, log: [], over: null, next: null };
  if (D) {
    S.run.daily = D.day; S.run.refunded = true; // rien à rembourser
    daily.started(u, 'bastion', D.day, now);
    log(S.run, `📅 Défi du jour · ${rule.icon} ${rule.name} : ${rule.desc}${wv ? ` · ${wv.icon} ${wv.name} : ${wv.desc}` : ''}`);
  }
  return S.run;
}
// défi du jour : score (manche survécue) enregistré au fil de la partie
// prix payé pour la partie (les parties lancées avant les prix par zone coûtaient 50) et Grêlons rendus à la manche 30
const priceOf = (run) => (run.price === undefined ? 50 : run.price);
const refundOf = (run) => GD.bastionRefund(priceOf(run));
const dailyRecord = (u, run, done, now = Date.now()) => { if (run.daily) daily.record(u, 'bastion', run.daily, run.G.wave, run.G.st.kills, done, now); };

// Actions de construction (dans l'ordre) ; from = nombre d'actions déjà appliquées selon la page (renvoi sans doublon)
function applyOps(u, from, list, now = Date.now()) {
  const run = live(ensure(u));
  if (!run) fail('Aucune partie en cours');
  if (!Array.isArray(list) || list.length > 80) fail('Actions invalides');
  if (!Number.isInteger(from) || from < 0 || from > run.nops) fail('Partie désynchronisée : elle va être rechargée');
  for (let i = run.nops - from; i < list.length; i++) {
    const err = BS.act(run.G, list[i]);
    if (err) { AC.flag(u, 'bastion', `action refusée (${err})`, now); fail(err); }
    run.nops++;
  }
  return run;
}

function launch(u, now = Date.now()) {
  const run = live(ensure(u));
  if (!run) fail('Aucune partie en cours');
  const err = BS.launch(run.G);
  if (err) fail(err);
  run.launchAt = now; run.abil = []; run.next = null;
  return run;
}

// Capacité de la tour principale : [id, c, r, tick] ; l'instant doit être possible (vitesse ×3 au plus depuis le lancement)
function ability(u, a, now = Date.now()) {
  const run = live(ensure(u));
  if (!run || run.G.phase !== 'wave') fail('Aucune vague en cours');
  if (!Array.isArray(a) || !B.ABILITIES[a[0]] || ![a[1], a[2], a[3]].every(Number.isInteger)) fail('Capacité invalide');
  const last = run.abil.length ? run.abil[run.abil.length - 1][3] : 0;
  const maxTick = Math.ceil((((now - run.launchAt) / 1000) * MAX_SPEED + 3) / B.TICK);
  // plafond propre à chaque capacité : autant d'utilisations que sa recharge (Forge comprise) le permet depuis le début de la vague
  // (un joueur honnête ne peut pas le dépasser, même en spammant ; le rejeu refuse de toute façon une capacité en recharge)
  const id = String(a[0]), cdTicks = Math.max(1, Math.round(BS.abilCd(run.G, id) / B.TICK));
  const uses = run.abil.reduce((n, x) => n + (x[0] === id), 0), cap = Math.floor(Math.max(0, a[3]) / cdTicks) + 1;
  const why = a[3] < last ? `capacité plus ancienne que la précédente (instant ${a[3]} < ${last})`
    : a[3] > maxTick ? `capacité trop tard pour le temps écoulé (instant ${a[3]} > ${maxTick})`
      : uses >= cap ? `${B.ABILITIES[id].name} : plus d’utilisations que sa recharge ne le permet (${uses + 1} > ${cap})` : null;
  if (why) { AC.flag(u, 'bastion', why, now); fail('Capacité refusée'); }
  run.abil.push([id, a[1], a[2], a[3]]);
  run.next = null;
  return run;
}

// Fin de la vague : le serveur la rejoue entièrement (même état de départ, mêmes capacités)
function endWave(u, opts = {}) {
  const now = opts.now || Date.now();
  const S = ensure(u), run = live(S);
  if (!run || run.G.phase !== 'wave') fail('Aucune vague en cours');
  if (!run.next) {
    const G2 = BS.clone(run.G);
    const r = BS.runWave(G2, run.abil);
    run.next = { G: G2, ticks: r.ticks, refused: r.refused };
  }
  const minMs = (run.next.ticks * B.TICK * 1000) / MAX_SPEED - 3000, elapsed = now - run.launchAt;
  if (elapsed < minMs) {
    if (elapsed < minMs * 0.5) AC.flag(u, 'bastion', `vague terminée trop vite (${Math.round(elapsed / 1000)} s au lieu de ${Math.round(minMs / 1000)} s)`, now);
    return { wait: Math.ceil(minMs - elapsed) };
  }
  if (run.next.refused) AC.flag(u, 'bastion', `${run.next.refused} capacité(s) impossible(s)`, now);
  run.G = run.next.G; run.next = null; run.abil = []; run.launchAt = 0;
  afterWave(u, S, run, opts);
  return { ok: true };
}

function log(run, text) { run.log.push(text); if (run.log.length > 12) run.log.shift(); }

// Récompenses d'une vague gagnée (ou fin de partie si la tour principale est détruite)
function afterWave(u, S, run, opts = {}) {
  const G = run.G, rnd = opts.rnd || Math.random, now = opts.now || Date.now();
  if (G.phase === 'over') { finish(u, S, run, 'lost', opts); return; }
  const w = G.wave, Z = B.ZONES[run.zone];
  run.xp += Math.round(GD.bastionXp(run.zone, w) * (run.xpMul ?? 1)); // taux figé au lancement (partie d'avant : ×1)
  // Runes de la manche (versées tout de suite : gardées même si la partie est perdue ensuite), défi du jour compris
  // (demande du propriétaire) : même barème qu'une partie normale de la zone du défi
  const runes = GD.bastionRunes(run.zone, w, G.infinite);
  S.runes += runes; S.runesTotal += runes; run.runes = (run.runes || 0) + runes;
  ach.add(u, 'bastionRunes', runes);
  if (w % 10 === 0) log(run, `Manche ${w} : +${runes} ${B.RUNES.icon} Runes`);
  if (run.daily) { // défi du jour : l'XP, les Runes et le score (ni plans, ni œufs, ni glaçons, ni records)
    dailyRecord(u, run, false, now);
    if (G.phase === 'won') log(run, `Manche ${B.WIN_WAVE} survécue : défi réussi ! Continue en mode infini pour monter au classement.`);
    return;
  }
  S.best[run.zone] = Math.max(S.best[run.zone] || 0, w);
  if (w % 10 === 0) { // gardien vaincu : un œuf de familier (15 %) OU des plans de la zone (jamais en double, plafond par gardien)
    const idx = (w / 10 - 1) % Z.bosses.length, gk = `${run.zone}:${idx}`, gname = (GD.MOBS[Z.bosses[idx]] || {}).name || 'Le gardien';
    if (rnd() < B.EGG_CHANCE) {
      pets.addEgg(u, run.zone, Math.min(2, Math.floor((w - 1) / 10)), now);
      run.eggs++;
      log(run, `Manche ${w} : un œuf de familier 🥚 (éclosion dans ${GD.PETS.INCUBATION_MIN} min) — pas de plan cette fois`);
    } else {
      const cap = GD.bastionBossCap(run.zone, idx), given = S.bossPlans[gk] || 0;
      const want = Math.min(w === B.WIN_WAVE ? B.PLANS.final : B.PLANS.boss, Math.max(0, cap - given));
      const keys = want ? dropPlans(S, run.zone, want, rnd) : [];
      S.bossPlans[gk] = given + keys.length;
      if (keys.length) grantPlans(u, S, run, keys);
      else if (given >= cap) log(run, `Manche ${w} : ${gname} a déjà donné tous ses plans (${cap}/${cap})`);
      else log(run, `Manche ${w} : gardien vaincu (tous les plans de la zone « ${Z.name} » sont déjà trouvés)`);
    }
  }
  if (w >= B.GLACON_FROM && (w - B.GLACON_FROM) % B.GLACON_EVERY === 0) {
    u.glacons = (u.glacons || 0) + 1; run.glacons = (run.glacons || 0) + 1;
    log(run, `Manche ${w} : +1 glaçon 🧊 (mode infini)`);
  }
  if (!run.refunded && w >= B.REFUND_WAVE - 1) {
    const back = refundOf(run);
    u.gold = (u.gold || 0) + back; run.refunded = true;
    log(run, `Manche ${B.REFUND_WAVE} atteinte : ${back} Grêlons remboursés 🌨️ (la moitié du prix)`);
  }
  if (G.phase === 'won') {
    const first = !(S.wins[run.zone] > 0);
    S.wins[run.zone] = (S.wins[run.zone] || 0) + 1;
    ach.add(u, 'bastionWins');
    const next = Object.entries(B.ZONES).find(([, z]) => z.unlock === run.zone);
    log(run, `Victoire dans la zone « ${Z.name} » !${first && next ? ` La zone « ${next[1].name} » est débloquée.` : ''}`);
    if (first) grantPlans(u, S, run, dropPlans(S, run.zone, B.PLANS.firstWin, rnd));
  }
}

// Fin de la partie : XP, statistiques et succès
function finish(u, S, run, reason, opts = {}) {
  const G = run.G;
  const levels = opts.grantXp ? opts.grantXp(u, run.xp) || 0 : 0;
  S.games++;
  ach.add(u, 'bastionGames'); ach.add(u, 'bastionBuilt', G.st.built); ach.add(u, 'bastionKills', G.st.kills); ach.setMax(u, 'bastionSynergy', G.st.syn || 0);
  dailyRecord(u, run, true, opts.now || Date.now());
  run.over = {
    daily: run.daily || null, reason, zone: run.zone, wave: G.wave, lostAt: G.lostAt || null, won: G.wave >= B.WIN_WAVE, xp: run.xp, levels,
    found: run.found || [], eggs: run.eggs, runes: run.runes || 0, refunded: run.refunded, refund: refundOf(run), kills: G.st.kills, built: G.st.built, syn: G.st.syn || 0, glacons: run.glacons || 0
  };
  run.next = null;
}

// Mise à jour de la taille de la carte : une partie commencée sur l'ancienne carte ne peut pas continuer.
// Elle est arrêtée proprement : XP gagnée versée, prix rendu s'il ne l'a pas encore été. Renvoie un message ou null.
function legacyCheck(u, grantXp) {
  const S = u && u.bastion, run = S && S.run;
  if (!run || !run.G || !Array.isArray(run.G.cells)) return null;
  if (run.G.cells.length === B.COLS * B.ROWS) { if (!run.over) BS.upgradeState(run.G); return null; }
  S.run = null;
  if (run.over) return null; // partie déjà finie : seul le récapitulatif disparaît
  const xp = run.xp || 0, back = run.refunded || run.daily ? 0 : priceOf(run);
  if (xp && grantXp) grantXp(u, xp);
  u.gold = (u.gold || 0) + back;
  S.games = (S.games || 0) + 1;
  return `🏰 La carte du Bastion s’agrandit : ta partie en cours (manche ${run.G.wave}) a été arrêtée. +${xp} XP${back ? ` et ${back} Grêlons rendus` : ''}.`;
}

// Autres actions : continue (mode infini après la victoire) · victory (terminer après la victoire) · abandon · close
function act(u, action, opts = {}) {
  const S = ensure(u);
  if (action === 'close') { if (S.run && S.run.over) S.run = null; return null; }
  const run = live(S);
  if (!run) fail('Aucune partie en cours');
  if (action === 'continue') { const err = BS.continueInfinite(run.G); if (err) fail(err); log(run, 'Mode infini : jusqu’où tiendras-tu ?'); return run; }
  if (action === 'victory') { if (run.G.phase !== 'won' && !(run.G.infinite && run.G.phase === 'build')) fail('La partie n’est pas gagnée'); finish(u, S, run, 'victory', opts); return run; }
  if (action === 'abandon') {
    // une vague en cours est perdue (seules les manches déjà gagnées comptent)
    if (run.G.phase === 'wave') { delete run.G.W; run.G.phase = 'build'; for (const b of run.G.b) b.fresh = {}; }
    finish(u, S, run, run.G.infinite ? 'victory' : 'abandon', opts);
    return run;
  }
  fail('Action inconnue');
}

// Méta-progression : achète le niveau suivant d'une amélioration (s'applique à partir de la partie suivante)
function buyMeta(u, key) {
  const S = ensure(u), M = B.META[key];
  if (!M) fail('Amélioration inconnue');
  const lvl = S.meta[key] || 0, cost = GD.bastionMetaCost(key, lvl);
  if (cost === null) fail('Cette amélioration est déjà au maximum');
  if (S.runes < cost) fail(`Il faut ${cost} ${B.RUNES.name} ${B.RUNES.icon}`);
  S.runes -= cost; S.meta[key] = lvl + 1;
  ach.setMax(u, 'bastionMeta', metaLevels(S));
  return { key, lvl: lvl + 1, cost, live: !!live(S) };
}
const metaLevels = (S) => Object.entries(S.meta || {}).reduce((a, [k, l]) => a + (B.META[k] ? Math.min(B.META[k].max, l) : 0), 0);
// Admin (tests) : donner des Runes
function giveRunes(u, n) { const S = ensure(u); S.runes += n; S.runesTotal += n; return S.runes; }

// Admin (tests) : donner des plans au hasard (n), ou tous ; renvoie les clés données
function givePlans(u, n) {
  const S = ensure(u);
  const out = [];
  if (n === 'tous') for (const k of GD.bastionPlanKeys()) { if (!S.unlocked.includes(k)) { S.unlocked.push(k); out.push(k); } }
  else for (const z of Object.keys(B.ZONES)) out.push(...dropPlans(S, z, Math.max(0, n - out.length), Math.random));
  const run = live(S);
  if (run) for (const k of out) if (!run.G.unlocked.includes(k)) run.G.unlocked.push(k);
  return out;
}

function publicState(u, now = Date.now()) {
  const S = ensure(u), run = S.run;
  return {
    price: Object.fromEntries(Object.keys(B.ZONES).map((z) => [z, GD.bastionPrice(z)])), gold: u.gold || 0, unlocked: S.unlocked, best: S.best, wins: S.wins, games: S.games, bossPlans: S.bossPlans,
    runes: S.runes, runesTotal: S.runesTotal, meta: S.meta,
    open: Object.fromEntries(Object.keys(B.ZONES).map((z) => [z, zoneOpen(S, z)])),
    run: run ? { daily: run.daily || null, zone: run.zone, G: run.G, nops: run.nops, abil: run.abil, elapsed: run.launchAt ? now - run.launchAt : 0, xp: run.xp, runes: run.runes || 0, found: run.found || [], eggs: run.eggs, refunded: run.refunded, log: run.log, over: run.over } : null
  };
}

// Classement : meilleure manche survécue par zone
function ladder(users) {
  return Object.fromEntries(Object.keys(B.ZONES).map((z) => [z, users.filter((u) => !u.banned && u.bastion && (u.bastion.best || {})[z] > 0)
    .sort((a, b) => b.bastion.best[z] - a.bastion.best[z] || ((b.bastion.wins || {})[z] || 0) - ((a.bastion.wins || {})[z] || 0))
    .slice(0, 10).map((u) => ({ pseudo: u.pseudo, title: ach.titleOf(u), wave: u.bastion.best[z], wins: (u.bastion.wins || {})[z] || 0 }))]));
}

module.exports = { BastionError, legacyCheck, ensure, start, applyOps, launch, ability, endWave, act, buyMeta, giveRunes, metaLevels, givePlans, dropPlans, planCandidates, publicState, ladder, zoneOpen };
