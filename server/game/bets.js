'use strict';
/*
 * Paris en Grêlons des viewers (défense de tour), mélangés au prototype de Game.
 * Ouverts pendant l'entracte qui précède une manche de boss (site ou « !parie » dans le chat Twitch),
 * fermés au début de la manche, réglés à sa fin (la tour tient) ou à la défaite (la tour tombe).
 * Deux questions : la tour tient / tombe, et le héros (joueur) qui fera le plus de dégâts pendant la manche.
 * Pari mutuel : les gagnants d'une question se partagent toutes ses mises au prorata de leur mise ;
 * sans gagnant, la question est remboursée. Les Grêlons ne sont jamais créés : rien à gagner à parier des deux côtés.
 * Les mises sont gardées dans db.data.bets : remboursées si le serveur redémarre ou si la partie s'arrête.
 */
const GD = require('../../shared/constants');
const achLib = require('../achievements');
const PF = require('../profile');

const B = GD.BETS;
// mots acceptés dans le chat pour la question de la tour
const TOWER_WORDS = { tient: 'tient', tiens: 'tient', tenir: 'tient', tiendra: 'tient', oui: 'tient', tombe: 'tombe', tombes: 'tombe', tomber: 'tombe', tombera: 'tombe', non: 'tombe' };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^@/, '').trim().toLowerCase();

module.exports = {
  // paris restés ouverts avant un redémarrage du serveur : mises rendues
  initBets() {
    this.betResult = null;
    if (this.db.data.bets) this.refundBets('le serveur a redémarré');
  },

  // notification au joueur (cloche 🔔 et message en direct si index.js a branché notifyUser)
  betNotify(userId, text) {
    if (this.notifyUser) return this.notifyUser(userId, text);
    const u = this.db.userById(userId);
    if (u) PF.pushNotif(u, text);
  },

  pickLabel(b, market, pick) {
    if (market === 'tower') return B.MARKETS.tower.picks[pick] || pick;
    const h = b.heroes.find((x) => x[0] === pick);
    return h ? `${h[1]} fait le plus de dégâts` : 'un héros parti';
  },

  // ouverture pour la manche de boss « wave » (à la fin de la manche précédente)
  openBets(wave) {
    if (this.db.data.bets) this.refundBets('paris annulés');
    const heroes = [...this.heroes.values()].filter((h) => !h.isBot).map((h) => [h.id, h.name, h.cls]);
    this.db.data.bets = {
      wave, run: this.run.id, state: 'open', boss: GD.BOSS_WAVES[this.eqWave(wave)] || [],
      heroes: heroes.length >= 2 ? heroes : [], // question des dégâts : à partir de 2 joueurs
      m: { tower: {}, dmg: {} } // mises : identifiant du compte → [choix, Grêlons]
    };
    this.db.markDirty();
    this.pushFeed(`🎲 Paris ouverts (manche ${wave}) : !parie tient 50 · !parie tombe 50${heroes.length >= 2 ? ' · !parie <pseudo> 50' : ''}`);
  },

  // mise d'un compte ; renvoie { error } ou { ok, text }
  placeBet(u, market, pick, amount) {
    const b = this.db.data.bets;
    if (!u || u.banned) return { error: 'Compte introuvable.' };
    if (!b || b.run !== this.run.id) return { error: 'Aucun pari en cours : les paris ouvrent pendant l’entracte qui précède une manche de boss.' };
    if (b.state !== 'open') return { error: 'Les paris sont fermés : la manche du boss a commencé.' };
    const M = b.m[market];
    if (!M) return { error: 'Pari inconnu.' };
    if (market === 'tower') {
      if (!B.MARKETS.tower.picks[pick]) return { error: 'Choix inconnu : « tient » ou « tombe ».' };
      // un défenseur ne parie pas contre sa propre tour
      if (pick === 'tombe' && this.heroes.has(u.id)) return { error: 'Ton héros défend la tour : tu ne peux pas parier qu’elle tombe !' };
    } else {
      if (!b.heroes.length) return { error: 'Pas de pari sur les dégâts pour ce boss (il faut au moins 2 joueurs).' };
      if (!b.heroes.some((h) => h[0] === pick)) return { error: 'Ce héros ne fait pas partie du pari.' };
    }
    const prev = M[u.id], back = prev ? prev[1] : 0, have = Math.floor((u.gold || 0) + back);
    let amt = amount === 'max' ? Math.min(B.MAX, have) : Math.floor(Number(amount));
    if (!Number.isFinite(amt) || amt <= 0) return { error: `Indique ta mise (de ${B.MIN} à ${B.MAX} Grêlons).` };
    amt = Math.min(B.MAX, amt);
    if (amt < B.MIN) return { error: `Mise minimale : ${B.MIN} Grêlons.` };
    if (have < amt) return { error: `Pas assez de Grêlons (tu en as ${have}).` };
    // comptes liés (même connexion) : pas de choix opposés sur la même question (ce serait un transfert de Grêlons déguisé)
    if (this.betLinked) {
      for (const [oid, [op]] of Object.entries(M)) {
        if (oid === u.id || op === pick) continue;
        const o = this.db.userById(oid);
        if (o && this.betLinked(u, o)) return { error: `Impossible : ${o.pseudo} utilise la même connexion que toi (comptes liés) et a parié sur un autre choix.` };
      }
    }
    u.gold = (u.gold || 0) + back - amt;
    M[u.id] = [pick, amt];
    if (!back) achLib.add(u, 'bets'); // paris faits (quêtes du jour)
    this.db.markDirty();
    return { ok: true, text: `🎲 Pari enregistré : ${amt} Grêlons sur « ${this.pickLabel(b, market, pick)} »${back ? ` (ta mise précédente de ${back} t’est rendue)` : ''}.` };
  },

  // « !parie tient 50 », « !parie tombe max », « !parie Pseudo 100 » (l'ordre des mots est libre)
  chatBet(u, words) {
    const b = this.db.data.bets;
    let amount = null, word = null;
    for (const w of words) {
      const n = norm(w);
      if (/^\d+$/.test(n)) amount = Number(n);
      else if (n === 'max' || n === 'tout') amount = 'max';
      else if (n && word === null) word = n;
    }
    if (!word) return { error: 'Exemple : !parie tient 50, !parie tombe 50 ou !parie <pseudo> 50.' };
    if (amount === null) return { error: `Indique ta mise : !parie ${word} 50 (de ${B.MIN} à ${B.MAX} Grêlons).` };
    if (TOWER_WORDS[word]) return this.placeBet(u, 'tower', TOWER_WORDS[word], amount);
    const h = b && b.heroes.find((x) => norm(x[1]) === word);
    if (!h) return { error: b && b.heroes.length ? `Héros « ${word} » introuvable dans le pari.` : 'Choix inconnu : « tient » ou « tombe ».' };
    return this.placeBet(u, 'dmg', h[0], amount);
  },

  // début de la manche : paris fermés (ou remboursés si ce n'est pas la manche prévue, ex. saut de manche par l'admin)
  lockBets(n) {
    const b = this.db.data.bets;
    if (!b || b.state !== 'open') return;
    if (b.wave !== n || b.run !== this.run.id) return this.refundBets('paris annulés');
    b.state = 'locked';
    this.db.markDirty();
    const pot = Object.values(b.m).reduce((t, M) => t + Object.values(M).reduce((a, x) => a + x[1], 0), 0);
    if (pot) this.pushFeed(`🎲 Paris fermés : ${pot} Grêlons en jeu !`);
  },

  // règlement d'une question : gagnants = choix dans « wins » ; renvoie [gagnants, Grêlons en jeu] (null : aucune mise)
  settleMarket(b, market, wins, label) {
    const entries = Object.entries(b.m[market]);
    if (!entries.length) return null;
    const pot = entries.reduce((a, [, x]) => a + x[1], 0);
    const W = entries.reduce((a, [, x]) => a + (wins.has(x[0]) ? x[1] : 0), 0);
    let winners = 0;
    for (const [uid, [pick, amt]] of entries) {
      const u = this.db.userById(uid);
      if (!u) continue;
      if (!W) { u.gold = (u.gold || 0) + amt; this.betNotify(uid, `🎲 Manche ${b.wave} : personne n’a trouvé « ${label} » : ta mise de ${amt} Grêlons est rendue.`); continue; }
      if (!wins.has(pick)) { this.betNotify(uid, `🎲 Pari perdu (manche ${b.wave}) : ${label}. Tu perds ${amt} Grêlons.`); continue; }
      const gain = Math.floor((pot * amt) / W);
      u.gold = (u.gold || 0) + gain;
      winners++;
      // succès : seulement un vrai gain (tout le monde du même côté : la mise est juste rendue)
      if (gain > amt) { achLib.add(u, 'betsWon'); achLib.check(u); }
      this.betNotify(uid, gain > amt ? `🎲 Pari gagné (manche ${b.wave}) : ${label} ! +${gain} Grêlons (mise ${amt}).`
        : `🎲 Pari gagné (manche ${b.wave}) : ${label} ! Mais tout le monde avait vu juste : ta mise de ${amt} Grêlons est rendue.`);
    }
    return [W ? winners : 0, pot];
  },

  // fin de la manche du boss (« tient ») ou défaite pendant cette manche (« tombe »)
  settleBets(outcome) {
    const b = this.db.data.bets;
    if (!b || b.state !== 'locked' || b.wave !== this.run.wave || b.run !== this.run.id) return;
    const towerLabel = outcome === 'tient' ? 'la tour a tenu' : 'la tour est tombée';
    const tower = this.settleMarket(b, 'tower', new Set([outcome]), towerLabel);
    // plus de dégâts pendant la manche (h.ws), parmi les joueurs du pari ; égalité : tous gagnants
    let dmg = null;
    if (b.heroes.length) {
      const score = (id) => { const h = this.heroes.get(id); return (h && h.ws && h.ws.dmg) || 0; };
      const top = Math.max(...b.heroes.map((x) => score(x[0])));
      const best = top > 0 ? b.heroes.filter((x) => score(x[0]) === top) : [];
      const names = best.map((x) => x[1]).join(' et ');
      const res = best.length ? this.settleMarket(b, 'dmg', new Set(best.map((x) => x[0])), `${names} a fait le plus de dégâts`) : this.settleMarket(b, 'dmg', new Set(), 'aucun dégât');
      if (res && best.length) dmg = [best[0][1], best[0][2], res[0], res[1]];
    }
    this.betResult = { w: b.wave, until: Date.now() + B.RESULT_SHOW * 1000, tower: tower ? [outcome === 'tient' ? 1 : 0, tower[0], tower[1]] : null, dmg };
    delete this.db.data.bets;
    this.db.markDirty();
    if (tower) this.pushFeed(`🎲 ${outcome === 'tient' ? 'La tour tient' : 'La tour tombe'} : ${tower[0]} parieur${tower[0] > 1 ? 's' : ''} se partage${tower[0] > 1 ? 'nt' : ''} ${tower[1]} Grêlons`);
    if (dmg) this.pushFeed(`🎲 Plus de dégâts : ${dmg[0]} — ${dmg[2]} parieur${dmg[2] > 1 ? 's' : ''} gagnant${dmg[2] > 1 ? 's' : ''}`);
  },

  // toutes les mises rendues (partie arrêtée, nouvelle partie, redémarrage du serveur)
  refundBets(reason) {
    const b = this.db.data.bets;
    if (!b) return;
    const back = {};
    for (const M of Object.values(b.m)) for (const [uid, [, amt]] of Object.entries(M)) back[uid] = (back[uid] || 0) + amt;
    for (const [uid, amt] of Object.entries(back)) {
      const u = this.db.userById(uid);
      if (!u) continue;
      u.gold = (u.gold || 0) + amt;
      this.betNotify(uid, `🎲 Paris remboursés (${reason}) : +${amt} Grêlons.`);
    }
    delete this.db.data.bets;
    this.db.markDirty();
  },

  // totaux d'une question : choix → [Grêlons, parieurs]
  betPools(M) {
    const out = {};
    for (const [pick, amt] of Object.values(M)) { const p = (out[pick] ||= [0, 0]); p[0] += amt; p[1]++; }
    return out;
  },

  // stream : { s: 1 ouverts | 2 fermés | 3 résultat, w: manche, bo: boss, t: tient [Grêlons, parieurs], f: tombe, d: [[pseudo, classe, Grêlons, parieurs]], n: héros du pari, r: résultat }
  betsSnap() {
    const b = this.db.data.bets;
    if (b && b.run === this.run.id) {
      const tp = this.betPools(b.m.tower), dp = this.betPools(b.m.dmg);
      const d = b.heroes.map((h) => [h[1], h[2], (dp[h[0]] || [0])[0], (dp[h[0]] || [0, 0])[1]]).sort((x, y) => y[2] - x[2]).slice(0, B.DMG_SHOW);
      return { s: b.state === 'open' ? 1 : 2, w: b.wave, bo: b.boss, t: tp.tient || [0, 0], f: tp.tombe || [0, 0], d, n: b.heroes.length };
    }
    const r = this.betResult;
    if (r && Date.now() < r.until && (r.tower || r.dmg)) return { s: 3, w: r.w, r: { t: r.tower, d: r.dmg } };
    return undefined;
  },

  // page joueur : paris en cours, mes mises
  betsState(userId) {
    const b = this.db.data.bets;
    if (!b || b.run !== this.run.id) return null;
    const tp = this.betPools(b.m.tower), dp = this.betPools(b.m.dmg);
    return {
      state: b.state, wave: b.wave, boss: b.boss.map((t) => (GD.MOBS[t] || {}).name || t), timer: b.state === 'open' && this.phase === 'intermission' ? Math.ceil(this.run.timer) : null,
      min: B.MIN, max: B.MAX, inRun: this.heroes.has(userId),
      tower: { tient: tp.tient || [0, 0], tombe: tp.tombe || [0, 0] },
      dmg: b.heroes.map((h) => ({ id: h[0], name: h[1], cls: h[2], pool: dp[h[0]] || [0, 0] })),
      mine: { tower: b.m.tower[userId] || null, dmg: b.m.dmg[userId] || null }
    };
  }
};
