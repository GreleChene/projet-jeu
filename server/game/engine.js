'use strict';
/*
 * Moteur de jeu autoritaire (côté serveur).
 * Simule la partie à TICK_RATE Hz, diffuse des instantanés à l'écran du stream
 * et un état personnel à chaque joueur.
 */
const GD = require('../../shared/constants');
const petsLib = require('../pets');
const achLib = require('../achievements');
const wardrobeLib = require('../wardrobe');
const crypto = require('crypto');
const Terrain = require('../../shared/terrain');
const U = require('./util');
const config = require('../config');

const { WORLD, CLASSES, MOBS, MOB_IDS, UPGRADES, PROGRESSION, BOSS_WAVES } = GD;
const MOB_INDEX = Object.fromEntries(MOB_IDS.map((id, i) => [id, i]));
const { PROJ_KINDS, ZONE_KINDS, HF, MF } = GD.NET;
const PROJ_INDEX = Object.fromEntries(PROJ_KINDS.map((k, i) => [k, i]));
const ZONE_INDEX = Object.fromEntries(ZONE_KINDS.map((k, i) => [k, i]));
const HAZARD_KINDS = ['ice', 'toxic', 'lava'];
const BUILDING_INDEX = Object.fromEntries(GD.BUILDINGS.map((b, i) => [b.family, i]));


// Arbre de compétences tiré au hasard pour une recrue de niveau donné, en respectant les règles de l'arbre (comme /api/me/skill) :
// sous le niveau CLASS_LEVEL, Paysan ; sinon une branche de classe au hasard, puis chaque point sur une compétence permise au hasard.
function randomTree(level, rnd = Math.random) {
  const PR = PROGRESSION, sk = {}, ids = Object.keys(GD.SKILLS), pick = (l) => l[Math.floor(rnd() * l.length)];
  let cls = 'habitant', pts = Math.floor(level / PR.SKILL_EVERY);
  if (level >= PR.CLASS_LEVEL && pts > 0) { cls = pick(GD.BASE_CLASSES); sk[`init_${cls}`] = 1; pts--; }
  while (pts > 0) {
    const cur = CLASSES[cls], base = GD.familyOf(cls), started = GD.startedBranch(sk);
    const legal = ids.filter((id) => {
      const n = GD.SKILLS[id];
      if ((sk[id] || 0) >= n.max) return false;
      if (n.init) { if (cur.tier === 0 || n.base !== base) return false; }
      else if (!n.core) {
        if (cur.tier === 0 || n.base !== base || (started && started !== n.spec)) return false;
        if (n.step === 1 && (sk[`init_${n.base}`] || 0) < GD.SKILL_MAX_RANK) return false;
        if (n.ult && level < PR.ULT_LEVEL) return false;
      }
      return !(n.requires && (sk[n.requires] || 0) < GD.requiredRank(n.requires));
    });
    if (!legal.length) break;
    const id = pick(legal), n = GD.SKILLS[id];
    sk[id] = (sk[id] || 0) + 1; pts--;
    if (n.spec && CLASSES[cls].tier === 1) cls = n.spec; // entrée dans la sous-branche : spécialisation
  }
  return { cls, skills: sk };
}

const DEFAULT_SETTINGS = {
  voteEvery: 2, // vote des viewers toutes les N manches
  difficulty: 1, // multiplicateur global
  intermission: 15, // secondes d'entracte entre deux manches (MVP de la manche sur le stream ; les votes ont lieu pendant les manches)
  bossIntermission: 30, // secondes d'entracte avant une manche de boss (MVP, préparation)
  autoNext: true, // enchaîne les manches automatiquement
  autoRestart: false, // relance une partie après une défaite
  dailyStart: true, // lance automatiquement des parties de défense de tour selon le planning…
  autoPlan: GD.AUTO_PLAN.map((x) => ({ ...x })), // … horaires (heure de Paris) et mode de chacun : rapide (35 manches) ou classique (100 manches)
  streamChat: true, // affiche les derniers messages de la salle du Conseil sur le stream
  streamMusic: true, // musique sur le stream (par zone : douce à l'entracte, épique en manche, angoissante avec un boss)
  autoWait: 300, // parties automatiques rapides : préparation et inscriptions, en secondes
  autoWaitClassic: 600, // parties automatiques classiques (100 manches) : préparation et inscriptions, en secondes
  autoMinHeroes: 3, // parties automatiques rapides : des recrues (bots) complètent l'équipe jusqu'à ce nombre de héros (jamais en classique)
  twistEvery: 2, // parties automatiques : un modificateur de partie (GD.TWISTS) une partie sur N (0 = jamais, 1 = toujours)
  endDelay: 5, // minutes d'affichage de l'écran de fin avant le retour à l'attente (0 = jusqu'à la validation de l'admin)
  joinWindow: 180, // secondes pendant lesquelles on peut rejoindre après le lancement (0 = toute la partie)
  prepTime: 15, // secondes de préparation avant la 1re manche
  maxHeroes: 200,
  maxAliveMobs: 260
};


class Game {
  constructor(db, io) {
    this.db = db;
    this.io = io;
    const saved = { ...(db.data.settings.game || {}) };
    if (!saved.timingV2) { if (saved.prepTime === 30) delete saved.prepTime; saved.timingV2 = true; }
    if (!saved.timingV3) { delete saved.intermission; delete saved.pause; saved.timingV3 = true; } // entracte unique (votes pendant les manches)
    if (!saved.timingV4) { delete saved.intermission; saved.timingV4 = true; } // entracte 15 s (MVP), 30 s avant un boss (paris)
    // planning des lancements automatiques (choix du propriétaire : planning B) à la place de « heure de référence + toutes les N heures » ;
    // recrues réduites à 3 (au quart du niveau du plus faible), jamais en partie classique
    if (!saved.autoPlanV1) { delete saved.dailyTime; delete saved.autoEvery; delete saved.autoPlan; delete saved.autoMinHeroes; saved.autoPlanV1 = true; }
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    this.nid = 1;
    this.heroes = new Map(); // id -> héros
    this.mobs = [];
    this.bossHealMul = 1; // Plaie maudite (recalculé à chaque tick)
    this.allies = []; // invocations
    this.projectiles = [];
    this.zones = [];
    this.events = [];
    this.feed = [];
    this.mobHash = new U.SpatialHash(80);
    this.rosterVersion = 1;
    this.time = 0;
    this.paused = false;
    this.speed = 1; // accélération du temps (tests admin : x1, x2, x3)
    this.resetRun();
    this.phase = 'lobby';
    this.mvp = null; // MVP de la dernière manche (bandeau de l'entracte sur le stream)
    this.refundOldBets(); // les paris ont été retirés : mises restées ouvertes avant la mise à jour remboursées
  }

  // Les paris en Grêlons ont été retirés du jeu : mises restées ouvertes dans la base (db.data.bets) rendues une fois
  refundOldBets() {
    const b = this.db.data.bets;
    if (!b) return;
    const back = {};
    for (const M of Object.values(b.m || {})) for (const [uid, x] of Object.entries(M || {})) back[uid] = (back[uid] || 0) + (Math.max(0, Math.floor(Number(Array.isArray(x) ? x[1] : 0))) || 0);
    const PF = require('../profile');
    for (const [uid, amt] of Object.entries(back)) {
      const u = amt > 0 && this.db.userById(uid);
      if (!u) continue;
      u.gold = (u.gold || 0) + amt;
      PF.pushNotif(u, `🎲 Les paris ont été retirés du jeu : ta mise est remboursée (+${amt} Grêlons).`);
    }
    delete this.db.data.bets;
    this.db.markDirty();
  }

  /* ============================== Partie ============================== */
  resetRun() {
    this.run = {
      id: Date.now(),
      seed: (Math.random() * 1e9) | 0,
      wave: 0,
      cleared: 0,
      uprooted: false,
      tower: { hp: GD.BALANCE.TOWER_BASE_HP, max: GD.BALANCE.TOWER_BASE_HP, boltT: 0, fireT: 2, frostT: 3, zapT: 1, meteorT: 5 },
      towerSpec: null, // spécialisation choisie au premier vote (attaque, defense, soin, mage)
      walls: [], // segments de remparts / murets
      // habitations : une par héros, du type de sa classe (refuge et soin entre les manches)
      buildings: [],
      // réserve d'équipe (pierre, bois, baies) et total récolté ; points de récolte de la carte
      res: Object.fromEntries(GD.RES_IDS.map((k) => [k, GD.HARVEST.START])),
      resEarned: Object.fromEntries(GD.RES_IDS.map((k) => [k, 0])),
      nodes: [],
      upgrades: Object.fromEntries(Object.keys(UPGRADES).map((k) => [k, 0])),
      history: [], // derniers choix des votes : [amélioration, niveau, manche]
      pactNext: false,
      pactActive: false,
      queue: [],
      spawnT: 0,
      bossPending: [],
      waveTime: 0,
      timer: 0, // compte à rebours de l'entracte
      vote: null,
      joinUntil: 0,
      startedAt: Date.now(),
      mode: this.nextMode || 'classic', // classic | quick
      difficulty: this.nextDifficulty || 'normal' // facile | normal | difficile
    };
    this.mobs = []; this.allies = []; this.projectiles = []; this.zones = [];
    for (const h of this.heroes.values()) this.resetHeroForRun(h);
    this.terrainChanged();
  }

  terrainChanged() {
    this.terrain = this.run.mode === 'quick' ? Terrain.terrainStateQuick(this.run.cleared, this.run.uprooted) : Terrain.terrainState(this.run.cleared, this.run.uprooted);
    this.terrainVersion = (this.terrainVersion || 0) + 1;
  }

  saveSettings() {
    this.db.data.settings.game = this.settings;
    this.db.markDirty();
  }

  // Seuls les héros présents au lancement (ou arrivés pendant la fenêtre d'inscription) participent
  removePlayerHeroes() {
    // (les recrues des parties automatiques partent avec les joueurs ; les bots ajoutés par l'admin restent)
    for (const h of [...this.heroes.values()]) if (!h.isBot || h.autoBot) { this.heroes.delete(h.id); this.allies = this.allies.filter((a) => a.ownerId !== h.id); }
    this.rosterVersion++;
  }

  canJoin() {
    return (this.phase === 'intermission' || this.phase === 'wave') && Date.now() < this.run.joinUntil;
  }

  openJoin(seconds) {
    const s = Number(seconds);
    this.run.joinUntil = s > 0 ? Date.now() + s * 1000 : Infinity;
    this.announce('Inscriptions ouvertes !', s > 0 ? `Tape !join dans le chat (${Math.round(s)} s)` : 'Tape !join dans le chat');
  }

  closeJoin() { this.run.joinUntil = 0; this.pushFeed('Les inscriptions à la bataille sont fermées.'); }

  maxWave() { return (GD.MODES[this.run.mode] || GD.MODES.classic).waves; }
  // Contenu (monstres, boss, terrain) : manche équivalente du classique
  eqWave(w) { return GD.equivalentWave(this.run.mode, w); }
  // Puissance (PV, dégâts, nombre, récompenses) : suit le nombre réel de manches jouées
  powerWave(w) { return Math.max(1, Math.round(w * ((GD.MODES[this.run.mode] || GD.MODES.classic).powerScale || 1))); }

  /*
   * Partie rapide : un boss prévu pour une manche classique avancée arrive plus tôt.
   * On ramène ses PV et dégâts de base à ceux du boss classique correspondant à la puissance de la manche.
   */
  bossFactor(type) {
    if (this.run.mode !== 'quick') return { hp: 1, dmg: 1 };
    const pw = this.powerWave(this.run.wave);
    const d0 = MOBS[type];
    if (!d0.boss) {
      // monstres d'une ère plus avancée que la puissance de la manche : un peu affaiblis (×0,75 par ère d'écart)
      // monstres « en avance » sur la puissance de la manche (ère plus avancée, ou apparition prévue plus tard) : affaiblis
      const powerEra = Math.min(3, Math.ceil(pw / 30));
      let k = Math.pow(0.75, Math.max(0, (d0.era || 1) - powerEra));
      if ((d0.era || 1) === powerEra && d0.from > pw) k *= Math.max(0.45, 1 - (d0.from - pw) * 0.05);
      return { hp: k, dmg: k };
    }
    const refWave = Math.min(100, Math.max(5, Math.floor(pw / 5) * 5));
    const ref = MOBS[(BOSS_WAVES[refWave] || ['sanglier_geant'])[0]], d = MOBS[type];
    // plusieurs boss en même temps (finale) : chacun est un peu moins résistant
    const together = (BOSS_WAVES[this.eqWave(this.run.wave)] || [type]).length;
    return { hp: Math.min(1, ref.hp / d.hp) / Math.sqrt(together), dmg: Math.min(1, ref.dmg / d.dmg) };
  }
  modeInfo() {
    const M = GD.MODES[this.run.mode] || GD.MODES.classic, D = GD.DIFFICULTIES[this.run.difficulty] || GD.DIFFICULTIES.normal;
    return { mode: this.run.mode, modeName: M.name, difficulty: this.run.difficulty, difficultyName: D.name, maxWave: M.waves, twist: this.run.twist || null };
  }

  // Modificateur de la partie en cours (« twist », GD.TWISTS) : valeur d'un réglage, ou la valeur par défaut
  twistVal(k, def) {
    const T = this.run && this.run.twist && GD.TWISTS[this.run.twist];
    return T && T[k] !== undefined ? T[k] : def;
  }

  // opts : { mode: 'classic' | 'quick', difficulty: 'facile' | 'normal' | 'difficile', twist: id d'un modificateur (GD.TWISTS) }
  startRun(fromWave = 1, opts = {}) {
    if (opts.mode && GD.MODES[opts.mode]) this.nextMode = opts.mode;
    if (opts.difficulty && GD.DIFFICULTIES[opts.difficulty]) this.nextDifficulty = opts.difficulty;
    this.removePlayerHeroes();
    this.resetRun();
    this.mvp = null;
    this.run.cleared = Math.max(0, Math.min(this.maxWave() - 1, (fromWave | 0) - 1));
    this.run.wave = this.run.cleared;
    this.run.twist = GD.isTwist(opts.twist) ? opts.twist : null;
    // si on démarre plus loin (test), on donne quelques ressources
    if (this.run.cleared > 0) for (const k of GD.RES_IDS) this.run.res[k] += this.run.cleared * 20;
    this.spawnNodes();
    this.terrainChanged();
    this.phase = 'intermission';
    // partie automatique : préparation et inscriptions plus longues, recrues ou annulation au début de la 1re manche
    this.run.auto = !!opts.auto;
    this.run.slot = opts.auto && typeof opts.slot === 'string' ? opts.slot : null; // horaire du planning qui l'a lancée (« HH:MM »)
    this.run.timer = Math.max(5, opts.prep || this.settings.prepTime);
    this.paused = false;
    this.openJoin(opts.join !== undefined ? opts.join : this.settings.joinWindow);
    const T = this.run.twist && GD.TWISTS[this.run.twist];
    if (T) this.pushFeed(`${T.icon} Modificateur : ${T.name} — ${T.short}`);
    this.announce('La bataille va commencer !', T ? `${T.icon} Modificateur : ${T.name}` : 'Rejoins la défense : tape !join dans le chat');
  }

  // Test (admin) : donne une amélioration gratuitement (ou la spécialisation de la tour)
  forceUpgrade(id) {
    const u = UPGRADES[id];
    if (!u || u.challenge || u.revive || u.save || this.run.upgrades[id] >= u.max) return false;
    if (u.tower && !this.run.towerSpec) this.run.towerSpec = u.tower;
    this.applyUpgrade(id, true);
    return true;
  }

  // Validation de l'écran de fin par un admin : nouvelle partie (si l'option est cochée) ou retour à l'attente
  endRunAck() {
    if (this.phase !== 'gameover' && this.phase !== 'victory') return false;
    if (this.settings.autoRestart) this.startRun(1);
    else { this.phase = 'lobby'; this.removePlayerHeroes(); this.resetRun(); }
    return true;
  }

  stopRun() {
    this.finishRun(false, true);
    this.removePlayerHeroes();
    this.phase = 'lobby';
    this.resetRun();
  }

  // fin de partie : l'écran de fin reste affiché endDelay minutes, puis retour à l'attente (ou relance)
  scheduleEnd() {
    const m = Number(this.settings.endDelay) || 0;
    this.run.endAt = m > 0 ? Date.now() + m * 60e3 : null;
  }

  gameOver() {
    this.phase = 'gameover';
    this.run.timer = 25;
    this.scheduleEnd();
    this.announce('La tour est tombée…', `Manche atteinte : ${this.run.wave}`);
    this.finishRun(false);
  }

  victory() {
    this.phase = 'victory';
    this.run.timer = 60;
    this.scheduleEnd();
    this.announce('VICTOIRE !', 'Les trois fléaux sont vaincus !');
    this.finishRun(true);
  }

  // Statistiques de fin de partie (persistantes)
  finishRun(won, silent) {
    // récapitulatif des récompenses de chaque héros (affiché sur le stream et la page joueur)
    const results = [];
    for (const h of this.heroes.values()) {
      const pay = this.payout(h) || { xp: h.runXp, gold: h.runGold, glacons: h.runGlacons || 0, levels: 0 };
      const harvest = Object.fromEntries(GD.RES_IDS.map((k) => [k, Math.floor((h.runHarvestBy || {})[k] || 0)]));
      results.push({ id: h.id, name: h.name, cls: h.cls, bot: !!h.isBot, kills: h.runKills || 0, harvest, ...pay });
      if (!h.isBot && this.onRunEnd) this.onRunEnd(h.userId, { won, wave: this.run.wave, kills: h.runKills || 0, harvest, dmg: Math.round(h.runDmg || 0), heal: Math.round(h.runHeal || 0), mvp: h.runMvp || 0, ...pay });
    }
    results.sort((a, b) => b.kills - a.kills);
    this.run.results = results;
    this.run.highlights = this.highlights();
    for (const h of this.heroes.values()) {
      const u = h.userId && this.db.userById(h.userId);
      if (!u) continue;
      u.stats.runs++;
      // une victoire compte comme la dernière manche du mode (35 en partie rapide, 100 en classique)
      u.stats.bestWave = Math.max(u.stats.bestWave, won ? this.maxWave() : this.run.cleared);
      // succès : victoires (difficile, partie rapide) et récolte de la partie
      if (won) { achLib.add(u, 'wins'); if (this.run.difficulty === 'difficile') achLib.add(u, 'winsHard'); if (this.run.mode === 'quick') achLib.add(u, 'winsQuick'); if (this.run.twist) achLib.add(u, 'winsTwist'); }
      achLib.add(u, 'harvest', GD.RES_IDS.reduce((a, k) => a + Math.floor((h.runHarvestBy || {})[k] || 0), 0));
      achLib.check(u);
    }
    this.db.markDirty();
    if (!silent) this.pushFeed(won ? 'Victoire !' : `Défaite à la manche ${this.run.wave}`);
  }

  setWave(n) {
    n = U.clamp(n | 0, 1, this.maxWave());
    this.mobs = []; this.projectiles = []; this.zones = [];
    this.run.queue = []; this.run.bossPending = [];
    this.run.cleared = n - 1;
    this.run.wave = n - 1;
    this.run.uprooted = this.eqWave(n) > 30;
    this.terrainChanged();
    if (this.phase === 'lobby' || this.phase === 'gameover' || this.phase === 'victory') this.phase = 'intermission';
    this.closeVote(true);
    this.startWave(n);
  }

  skipWave() {
    if (this.phase !== 'wave') return;
    this.mobs = []; this.run.queue = []; this.run.bossPending = [];
    this.projectiles = this.projectiles.filter((p) => p.side !== 'mob');
  }

  /* ============================== Héros ============================== */
  heroCount() { return this.heroes.size; }
  // héros qui comptent pour la difficulté (nombre, PV et dégâts des monstres…) : les recrues des parties automatiques n'en font pas partie
  scaleHeroes() { let n = 0; for (const h of this.heroes.values()) if (!h.autoBot) n++; return n; }

  // Renvoie le héros, ou { error } si impossible
  joinUser(user) {
    if (this.heroes.has(user.id)) return this.heroes.get(user.id);
    if (this.phase === 'lobby' || this.phase === 'gameover' || this.phase === 'victory') return { error: 'Aucune bataille en cours : attends que l’admin en lance une.' };
    if (!this.canJoin()) return { error: 'Les inscriptions pour cette bataille sont fermées.' };
    if (this.heroes.size >= this.settings.maxHeroes) return { error: 'La bataille est complète.' };
    const h = this.makeHero({ id: user.id, userId: user.id, name: user.pseudo, isBot: false });
    this.lockProfile(h, user);
    this.refreshHero(h);
    h.hp = h.maxHp;
    this.heroes.set(h.id, h);
    this.rosterVersion++;
    this.pushFeed(`${h.name} rejoint la défense !`);
    this.fx(['text', h.x, h.y - 40, 'Nouveau héros !', GD.PALETTE.ui.gold]);
    return h;
  }

  // Partie automatique, fin de la préparation : annulée sans joueur ; sinon, en partie rapide seulement, des recrues complètent l'équipe
  // (quart du niveau du joueur le plus bas, arrondi au-dessous, au moins 1 ; classe et compétences au hasard, sans armure). Renvoie false si la partie est annulée.
  autoFill() {
    const players = [...this.heroes.values()].filter((h) => !h.isBot);
    if (!players.length) {
      this.stopRun();
      this.announce('Bataille annulée', 'Aucun joueur inscrit');
      this.pushFeed('🚫 Aucun joueur inscrit : la bataille automatique est annulée.');
      return false;
    }
    // pas de recrues en partie classique (100 manches) : seulement les joueurs (demande du propriétaire)
    const need = this.run.mode === 'classic' ? 0 : Math.max(0, (this.settings.autoMinHeroes || 0) - this.heroes.size);
    if (need) {
      const lvl = Math.max(1, Math.floor(Math.min(...players.map((h) => h.level || 1)) / 4)); // quart du plus bas niveau (demande du propriétaire)
      for (let i = 0; i < need; i++) {
        const tree = randomTree(lvl);
        const h = this.addBot({ level: lvl, tree, noGear: true, name: `Recrue${this.nid}` });
        h.autoBot = true;
      }
      this.pushFeed(`🤖 ${need} recrue${need > 1 ? 's' : ''} de niveau ${lvl} rejoigne${need > 1 ? 'nt' : ''} la défense.`);
    }
    return true;
  }

  addBot(opts = {}) {
    const all = GD.CLASS_IDS.filter((c) => c !== 'habitant');
    const cls = opts.tree ? opts.tree.cls : CLASSES[opts.cls] ? opts.cls : U.pick(all);
    const lvl = opts.level ? U.clamp(opts.level | 0, 1, PROGRESSION.MAX_LEVEL) : (CLASSES[cls].tier === 2 ? 8 + ((Math.random() * 12) | 0) : CLASSES[cls].tier === 1 ? 3 + ((Math.random() * 5) | 0) : 1 + ((Math.random() * 3) | 0));
    // équipement : pièces utilisables par la classe, rareté plus haute avec le niveau
    const gear = {};
    for (const slot of GD.SLOTS) {
      const opt = Object.keys(GD.TEMPLATES).filter((k) => GD.TEMPLATES[k].slot === slot && !GD.TEMPLATES[k].boss && !GD.TEMPLATES[k].jewel && GD.canUse(k, cls));
      if (opts.noGear || !opt.length || Math.random() < 0.15) continue; // recrue : sans armure
      let r = GD.rollRarity();
      for (let i = 0; i < Math.floor(lvl / 15); i++) r = Math.max(r, GD.rollRarity());
      gear[slot] = { t: U.pick(opt), r };
    }
    const id = 'bot_' + this.nid;
    const h = this.makeHero({ id, userId: null, name: opts.name || `Bot${this.nid}`, isBot: true });
    h.bot = {
      cls, level: lvl,
      look: GD.randomLook(),
      gear,
      skills: opts.tree ? opts.tree.skills : (() => {
        // bots : initiation, puis la branche de leur spécialisation (ultime compris)
        const sk = {};
        const c = CLASSES[cls];
        let pts = Math.floor(lvl / PROGRESSION.SKILL_EVERY);
        const base = c.tier === 0 ? null : c.tier === 1 ? cls : c.parent;
        if (base && pts > 0) { sk[`init_${base}`] = Math.min(GD.SKILL_MAX_RANK, pts); pts -= sk[`init_${base}`]; }
        if (c.tier !== 2) return sk;
        for (const id of [1, 2, 3, 4, 5].map((i) => `${cls}_${i}`)) { sk[id] = 2; pts -= 2; }
        sk[`${cls}_ult`] = 1; pts--;
        const pool = [1, 2, 3, 4, 5, 'u1', 'u2'].map((i) => `${cls}_${i}`).filter((id) => GD.SKILLS[id]);
        for (let i = 0; i < 60 && pts > 0; i++) { const id = pool[i % pool.length]; if ((sk[id] || 0) < GD.SKILL_MAX_RANK) { sk[id] = (sk[id] || 0) + 1; pts--; } }
        return sk;
      })(),
      attrs: (() => { const a = GD.emptyAttrs(); for (let i = 1; i < lvl; i++) a[U.pick(GD.ATTR_IDS)]++; return a; })(),
      ai: { stance: U.pick(['offensive', 'balanced', 'defensive', 'harvest']), target: U.pick(['nearest', 'weakest', 'strongest', 'tower']), ult: U.pick(['asap', 'smart', 'boss']), zone: opts.tree ? U.pick(Object.keys(GD.AI_OPTIONS.zone)) : 'libre', dodge: U.pick(['always', 'always', 'hurt', 'never']) }
    };
    this.refreshHero(h);
    h.hp = h.maxHp;
    this.heroes.set(id, h);
    this.rosterVersion++;
    return h;
  }

  removeHero(id) {
    const h = this.heroes.get(id);
    if (!h) return;
    this.payout(h);
    this.heroes.delete(id);
    this.allies = this.allies.filter((a) => a.ownerId !== id);
    this.rosterVersion++;
    this.pushFeed(`${h.name} quitte la bataille.`);
  }

  makeHero({ id, userId, name, isBot }) {
    const a = Math.random() * Math.PI * 2;
    return {
      nid: this.nid++, id, userId, name, isBot,
      x: WORLD.CX + Math.cos(a) * 110, y: WORLD.CY + Math.sin(a) * 80,
      facing: a, alive: true, hp: 1, maxHp: 1, ult: 0, atkT: 0, retargetT: 0, target: null,
      buffs: {}, status: {}, timers: { stealth: 0, dash: 3, heal: 2, summon: 0, aura: 0, quake: 3, hawk: 1, trap: 2, storm: 0 },
      zombie: false, deathX: 0, deathY: 0, attackAnim: 0,
      runKills: 0, runGold: 0, runXp: 0, runDodges: 0, runCombos: 0, comboAt: -99, idleAngle: a, dashing: null, chain: null
    };
  }

  resetHeroForRun(h) {
    h.alive = true; h.zombie = false; h.buffs = {}; h.status = {}; h.ult = 0; h.dashing = null; h.chain = null;
    h.ws = null; h.runDmg = 0; h.runBossDmg = 0; h.runBigHit = 0; h.runHeal = 0; h.runHv = 0; h.runMvp = 0; h.runDodges = 0; h.runCombos = 0; h.comboAt = -99;
    h.runKills = 0; h.runGold = 0; h.runXp = 0; h.runGlacons = 0; h.runItems = []; h.paid = false; h.runHarvest = 0; h.runHarvestBy = {}; h.lastHitBy = null;
    const a = Math.random() * Math.PI * 2;
    h.x = WORLD.CX + Math.cos(a) * 110; h.y = WORLD.CY + Math.sin(a) * 80;
    this.refreshHero(h);
    h.hp = h.maxHp;
  }

  // Source des données du héros (profil joueur ou bot)
  heroProfile(h) {
    if (h.isBot) return h.bot;
    return this.db.userById(h.userId);
  }

  // Profil utilisé pour les statistiques : figé au moment où le joueur rejoint la bataille
  statsProfile(h) {
    if (h.isBot) return h.bot;
    return h.lock || this.db.userById(h.userId);
  }

  lockProfile(h, u) {
    const clone = (o) => JSON.parse(JSON.stringify(o || {}));
    h.lock = { cls: u.cls, level: u.level, attrs: clone(u.attrs), skills: clone(u.skills), house: clone(GD.houseOf(u)), gear: this.db.gearOf(u) };
  }

  // Recalcule les statistiques à partir du profil (classe, niveau, armures, améliorations)
  refreshHero(h) {
    const p = this.statsProfile(h);
    const live = this.heroProfile(h);
    if (!p || !live) return;
    const prevCls = h.cls;
    // apparence et comportement (IA) restent modifiables ; classe, niveau, stats, équipement et habitation sont figés
    h.cls = p.cls; h.level = p.level; h.look = live.look; h.ai = live.ai;
    // récolte en défense de tour : améliorée par « Récolteur aguerri » (expéditions)
    const mu = (live.mini && live.mini.up) || {};
    // familier principal (niveau 10+) : accompagne le héros sur le stream, purement esthétique
    h.petLook = h.isBot ? null : petsLib.streamLook(live);
    // titre équipé (succès) : affiché au-dessus du héros sur le stream
    const title = h.isBot ? null : achLib.titleOf(live);
    if (title !== (h.title || null)) { h.title = title; this.rosterVersion++; }
    // garde-robe : cosmétiques portés (tenue, teintures, accessoires, effets du stream), purement visuels
    h.cos = h.isBot ? null : wardrobeLib.streamCos(live);
    h.harvestMul = Object.fromEntries(GD.RES_IDS.map((k) => [k, 1 + 0.1 * (mu['harvest_' + k] || 0)]));
    h.gear = GD.gearFor(p.cls, h.isBot ? p.gear : h.lock ? h.lock.gear : this.db.gearOf(p));
    h.attrs = p.attrs;
    const c = CLASSES[h.cls] || CLASSES.habitant;
    const ratio = h.maxHp > 1 ? h.hp / h.maxHp : 1;
    const st = GD.computeStats({ cls: h.cls, level: h.level, gear: h.gear, skills: p.skills, attrs: p.attrs, upgrades: this.run.upgrades });
    // l'ultime n'est utilisable qu'une fois débloqué dans l'arbre ; les créatures se débloquent aussi dans la branche
    h.skills = p.skills || {};
    h.ultUnlocked = GD.ultUnlocked(h.skills, h.cls);
    h.summonRanks = GD.summonRanks(h.skills, h.cls);
    Object.assign(h, st);
    // effet secondaire « récolte » des objets
    if (st.mods && st.mods.harvest) for (const k of GD.RES_IDS) h.harvestMul[k] *= 1 + st.mods.harvest;
    // monture (chevalier) : seulement une fois l'ultime débloqué, et plus rapide
    h.mounted = !!(c.mount && h.ultUnlocked);
    if (h.mounted) h.speed *= 1.16;
    h.hp = Math.max(1, Math.min(h.maxHp, Math.round(h.maxHp * ratio)));
    // amélioration spéciale de l'habitation (selon la classe actuelle)
    const fam = GD.familyOf(h.cls), sp = GD.HOUSE_SPECIALS[fam], lvl = GD.houseSpecial(p, fam) * (sp ? sp.per : 0);
    h.xpMult = 1; h.summonMult = 1; h.auraMult = 1;
    if (fam === 'soldat') h.armor = Math.min(0.75, h.armor + lvl);
    else if (fam === 'mage') h.ultRate += lvl;
    else if (fam === 'habitant') h.xpMult = 1 + lvl;
    else if (fam === 'eleveur') h.summonMult = 1 + lvl;
    else if (fam === 'menestrel') h.auraMult = 1 + lvl;
    const hb = this.run.buildings.find((b) => b.owners.includes(h.id));
    if (hb && hb.family === fam) this.recomputeBuilding(hb, true);
    if (prevCls && prevCls !== h.cls) {
      this.allies = this.allies.filter((a) => a.ownerId !== h.id);
      h.ult = 0;
      this.fx(['text', h.x, h.y - 46, c.name + ' !', c.color]);
      this.pushFeed(`${h.name} devient ${c.name} !`);
    }
    this.rosterVersion++;
  }

  // Gain d'XP et de Grêlons (monnaie personnelle persistante)
  reward(h, xp, gold) {
    const M = GD.MODES[this.run.mode] || GD.MODES.classic, D = GD.DIFFICULTIES[this.run.difficulty] || GD.DIFFICULTIES.normal;
    const mult = (this.run.pactActive ? 2 : 1) * M.rewards * D.rewards * this.twistVal('rewards', 1);
    xp = Math.round(xp * mult * (h.xpMult || 1)); gold = Math.round(gold * mult * this.twistVal('gold', 1));
    // tout est mis de côté et versé à la fin de la partie (payout)
    h.runXp += xp; h.runGold += gold;
    this.savePending(h);
  }

  // Les récompenses en attente sont aussi enregistrées dans le profil : un redémarrage du serveur ne les perd pas
  savePending(h) {
    if (h.isBot || h.paid) return;
    const p = this.db.userById(h.userId);
    if (!p) return;
    p.pending = { xp: h.runXp, gold: h.runGold, glacons: h.runGlacons || 0, items: (h.runItems || []).slice(), run: this.run.id };
    this.db.markDirty();
  }

  // Verse des récompenses restées en attente (partie interrompue par un redémarrage)
  settlePending(p) {
    const r = p.pending;
    delete p.pending;
    if (!r) return;
    p.gold += r.gold || 0;
    p.glacons = (p.glacons || 0) + (r.glacons || 0);
    this.giveRunItems(p, r.items);
    this.grantXp(p, r.xp || 0);
    this.db.markDirty();
  }

  // Versement des récompenses de la partie (fin de partie, ou départ du héros)
  payout(h) {
    if (h.isBot || h.paid) return;
    h.paid = true;
    const p = this.db.userById(h.userId);
    if (!p) return;
    delete p.pending;
    p.gold += h.runGold;
    p.glacons = (p.glacons || 0) + (h.runGlacons || 0);
    const items = this.giveRunItems(p, h.runItems);
    const levels = this.grantXp(p, h.runXp);
    this.db.markDirty();
    const res = { xp: h.runXp, gold: h.runGold, glacons: (h.runGlacons || 0) + levels * PROGRESSION.GLACONS_PER_LEVEL, levels, items };
    if (this.onPayout) this.onPayout(p, res);
    return res;
  }

  // Pièces de sets de boss gagnées pendant la partie : ajoutées à l'inventaire (succès « butin de boss »)
  giveRunItems(p, items) {
    const out = [];
    for (const it of items || []) {
      if (!it || !GD.TEMPLATES[it.t] || p.inventory.some((x) => x.uid === it.uid)) continue;
      out.push(this.db.giveItem(p, it));
      achLib.add(p, 'bossItems');
    }
    return out.map((it) => ({ t: it.t, r: it.r }));
  }

  // Ajoute de l'XP à un profil joueur (montées de niveau + points de stat). Utilisé aussi par l'admin.
  grantXp(p, xp) {
    p.xp += Math.max(0, Math.round(xp));
    const before = p.level;
    while (p.level < PROGRESSION.MAX_LEVEL && p.xp >= PROGRESSION.xpForLevel(p.level)) {
      p.xp -= PROGRESSION.xpForLevel(p.level);
      p.level++;
    }
    if (p.level >= PROGRESSION.MAX_LEVEL) p.xp = 0;
    this.db.syncAttrPoints(p);
    if (p.level > before) p.glacons = (p.glacons || 0) + (p.level - before) * PROGRESSION.GLACONS_PER_LEVEL;
    this.db.markDirty();
    const gained = p.level - before;
    const h = this.heroes.get(p.id);
    if (gained > 0 && h) {
      this.refreshHero(h);
      this.fx(['lvl', h.x, h.y, p.level]);
      this.fx(['text', h.x, h.y - 70, `+${gained} point${gained > 1 ? 's' : ''} de stat · +${gained * PROGRESSION.GLACONS_PER_LEVEL} 🧊`, GD.PALETTE.fx.xp]);
      if (before < PROGRESSION.CLASS_LEVEL && p.level >= PROGRESSION.CLASS_LEVEL) this.pushFeed(`${h.name} peut choisir sa classe !`);
    }
    return gained;
  }

  /* ======================= MVP et moments forts ======================= */
  // héros (joueur ou bot) à qui revient une action : le héros lui-même, ou le maître d'une invocation
  creditOf(src) {
    if (!src) return null;
    if (src.cls && this.heroes.get(src.id) === src) return src;
    return src.ownerId !== undefined ? this.heroes.get(src.ownerId) || null : null;
  }
  // statistiques de la manche en cours (h.ws : dégâts, soins, récolte) et de la partie
  credit(src, kind, n, opts) {
    const h = this.creditOf(src);
    if (!h || !(n > 0)) return;
    const ws = (h.ws ||= { dmg: 0, heal: 0, hv: 0 });
    ws[kind] += n;
    if (kind === 'dmg') {
      h.runDmg = (h.runDmg || 0) + n;
      if (opts && opts.boss) h.runBossDmg = (h.runBossDmg || 0) + n;
      if (opts && opts.hit) h.runBigHit = Math.max(h.runBigHit || 0, n);
    } else if (kind === 'heal') h.runHeal = (h.runHeal || 0) + n;
    else h.runHv = (h.runHv || 0) + n;
  }
  // MVP de la manche (joueurs seulement, à partir de 2 joueurs) : le plus de dégâts, de soins, de récolte
  waveMvp() {
    const players = [...this.heroes.values()].filter((h) => !h.isBot);
    if (players.length < 2) return null;
    const list = GD.MVP.CATS.map((c) => {
      let best = null, bv = 0;
      for (const h of players) { const v = (h.ws && h.ws[c.id]) || 0; if (v > bv) { bv = v; best = h; } }
      return best ? { h: best, v: Math.round(bv) } : null;
    });
    if (!list.some(Boolean)) return null;
    return list;
  }
  // moments forts de la partie (écran de fin) : [icône, titre, pseudo, classe, valeur, unité]
  highlights() {
    const players = [...this.heroes.values()].filter((h) => !h.isBot);
    const out = [];
    for (const [k, icon, title, unit] of GD.MVP.HIGHLIGHTS) {
      let best = null;
      for (const h of players) if ((h[k] || 0) > 0 && (!best || h[k] > best[k])) best = h;
      if (best) out.push([icon, title, best.name, best.cls, Math.round(best[k]), unit]);
    }
    return out;
  }

  /* ============================== Manches ============================== */
  aliveHeroes() {
    const out = [];
    for (const h of this.heroes.values()) if (h.alive) out.push(h);
    return out;
  }

  startWave(n) {
    const r = this.run;
    // le vote de la manche précédente (resté ouvert pendant l'entracte) s'applique au début de cette manche
    const voted = this.closeVote();
    r.wave = n;
    r.begun = true; // la récolte est possible à partir de la 1re manche (pas pendant la préparation)
    r.pactActive = r.pactNext;
    r.pactNext = false;
    r.waveTime = 0;
    this.phase = 'wave';
    for (const h of this.heroes.values()) h.windUsed = false; // « second souffle » (set du Voyageur) : une fois par manche
    // Les viewers votent pendant la manche et l'entracte (toutes les « voteEvery » manches) ; le résultat s'applique au début de la manche suivante
    if (this.isVoteWave(n)) this.openVote();
    this.buildWave(n);
    this.spawnHazards(n);
    const eq = this.eqWave(n);
    const era = GD.eraFor(r.mode, n), prevEra = GD.eraFor(r.mode, n - 1);
    const boss = BOSS_WAVES[eq];
    if (eq === 100) this.announce(`MANCHE ${n}`, 'Les trois fléaux se lèvent ensemble…');
    else if (eq === 30) this.announce(`MANCHE ${n}`, 'Les arbres se déracinent !');
    else if (boss) this.announce(`MANCHE ${n}`, 'Un boss approche…');
    else if (n === 1 && r.twist && GD.TWISTS[r.twist]) this.announce(`MANCHE ${n}`, `${GD.TWISTS[r.twist].icon} ${GD.TWISTS[r.twist].name}`);
    else if (n === 1 || era !== prevEra) this.announce(`MANCHE ${n}`, era.name);
    else this.announce(`MANCHE ${n}`, r.pactActive ? 'Pacte de sang : ennemis renforcés !' : voted || '');
    if (voted) this.pushFeed(voted);
    if (era !== prevEra && era.id === 'poison') this.pushFeed('La corruption s’étend : attention au poison !');
    if (era !== prevEra && era.id === 'fire') this.pushFeed('La terre s’embrase…');
  }

  waveCleared() {
    const r = this.run;
    this.zones = this.zones.filter((z) => !HAZARD_KINDS.includes(z.kind));
    r.cleared = Math.max(r.cleared, r.wave);
    const bossCount = r.bossCount > 0 ? r.bossCount : (BOSS_WAVES[this.eqWave(r.wave)] || []).length;
    const wasBoss = bossCount > 0;
    if (wasBoss || r.mode === 'quick') this.terrainChanged(); // partie rapide : corruption à chaque manche
    // MVP de la manche (bandeau de l'entracte sur le stream), puis nouvelles statistiques pour la manche suivante
    const mvp = this.waveMvp();
    this.mvp = mvp ? { w: r.wave, list: mvp.map((x) => (x ? [x.h.name, x.h.cls, x.v] : 0)) } : null;
    if (mvp) {
      const won = new Set(mvp.filter(Boolean).map((x) => x.h));
      for (const h of won) {
        h.runMvp = (h.runMvp || 0) + 1;
        this.fx(['text', Math.round(h.x), Math.round(h.y) - 96, '🌟 MVP', GD.PALETTE.ui.gold]);
        const u = h.userId && this.db.userById(h.userId);
        if (u) { achLib.add(u, 'mvp'); achLib.check(u); }
      }
      this.pushFeed(`🌟 MVP manche ${r.wave} : ` + mvp.map((x, i) => (x ? `${GD.MVP.CATS[i].icon} ${x.h.name}` : '')).filter(Boolean).join(' · '));
    }
    for (const h of this.heroes.values()) h.ws = null;
    // récompenses de fin de manche
    for (const h of this.heroes.values()) {
      const B = GD.BALANCE;
      const pw = this.powerWave(r.wave);
      this.reward(h, B.WAVE_XP_BASE + pw * B.WAVE_XP_PER_WAVE, B.WAVE_GRELONS_BASE + Math.ceil(pw * B.WAVE_GRELONS_PER_WAVE));
      // un glaçon (coffre) par boss vaincu
      if (bossCount) {
        const n = Math.round(bossCount * GD.GLACONS.PER_BOSS * this.twistVal('glacons', 1));
        h.runGlacons = (h.runGlacons || 0) + n;
        // butin de boss : parfois une pièce du set de boss de l'ère (joueurs seulement), versée en fin de partie
        if (!h.isBot) for (let i = 0; i < bossCount; i++) {
          if (Math.random() >= GD.BOSS_LOOT.CHANCE * this.twistVal('bossLoot', 1)) continue;
          const era = GD.eraOfWave(this.eqWave(r.wave)).id, it = { uid: crypto.randomUUID(), ...GD.rollBossItem(era, Math.random) };
          (h.runItems ||= []).push(it);
          const name = GD.itemName(it, h.cls), rar = it.r >= 5 ? '???' : GD.RARITIES[it.r].name.toLowerCase();
          this.pushFeed(`🎁 ${h.name} obtient ${name} (${rar}) !`);
          this.fx(['text', Math.round(h.x), Math.round(h.y) - 100, `🎁 ${name}`, GD.RARITIES[it.r].color]);
        }
        this.savePending(h);
        this.fx(['text', Math.round(h.x), Math.round(h.y) - 80, `+${n} 🧊`, '#bfe6ff']);
      }
      if (h.zombie) { h.zombie = false; this.rosterVersion++; }
      const u = h.userId && this.db.userById(h.userId);
      if (u) u.stats.bestWave = Math.max(u.stats.bestWave, r.cleared);
      // garde-robe : boss vaincus en étant dans la partie (tenues et effets des boss)
      if (u && bossCount && !h.isBot && this.onBossDefeated) this.onBossDefeated(u, BOSS_WAVES[this.eqWave(r.wave)] || []);
    }
    // Soin d'entracte de la tour : 10 % des PV max, jusqu'à 75 % avec une tour de soin au maximum (Fontaine de vie)
    const healPct = GD.BALANCE.INTERMISSION_HEAL + 0.13 * (r.upgrades.so_fountain || 0);
    for (const h of this.heroes.values()) if (h.alive && h.hp < h.maxHp) this.healHero(h, h.maxHp * healPct);
    this.fx(['healring', WORLD.CX, WORLD.CY, 260]);
    // Sanctuaire des âmes (tour de soin) : réanime 1 héros mort (2 au niveau 2)
    const dead = U.shuffle([...this.heroes.values()].filter((h) => !h.alive)).slice(0, r.upgrades.so_sanctuary || 0);
    for (const h of dead) { this.reviveHero(h); this.pushFeed(`⛑️ Le sanctuaire réanime ${h.name} !`); }
    // remparts et murets : nouveaux PV selon la manche, et une partie est réparée
    this.refreshWalls(GD.WALLS.REPAIR);
    this.respawnNodes();
    r.pactActive = false;
    if (r.wave >= this.maxWave()) { this.closeVote(true); return this.victory(); }
    // le vote reste ouvert pendant l'entracte : il est appliqué au début de la manche suivante
    this.phase = 'intermission';
    // entracte plus long avant un boss : le temps de se préparer
    const bossNext = this.isBossWave(r.wave + 1);
    r.timer = bossNext ? this.settings.bossIntermission : this.settings.intermission;
    this.announce(`Manche ${r.wave} terminée !`, bossNext ? '⚠️ Un boss approche : préparez-vous !' : wasBoss ? 'Le terrain se transforme…' : 'Récoltez avant la prochaine manche !');
  }

  isBossWave(n) { return n >= 1 && n <= this.maxWave() && !!BOSS_WAVES[this.eqWave(n)]; }

  // partie rapide : vote à chaque manche ; classique : réglage de l'admin
  voteEvery() { return Math.max(1, Math.round((GD.MODES[this.run.mode] || {}).voteEvery || this.settings.voteEvery || 2)); }

  isVoteWave(w) {
    const n = this.voteEvery();
    return w > 0 && w % n === 0;
  }

  nextVoteWave() {
    const n = this.voteEvery();
    return (Math.floor(this.run.cleared / n) + 1) * n;
  }

  // Ajoute des ressources à la réserve d'équipe (n peut être négatif : test admin)
  addRes(k, n) {
    const r = this.run;
    r.res[k] = Math.max(0, (r.res[k] || 0) + n);
    if (n > 0) r.resEarned[k] = (r.resEarned[k] || 0) + n;
  }
  resStock() { return Object.fromEntries(GD.RES_IDS.map((k) => [k, Math.floor(this.run.res[k] || 0)])); }

  /* ============================== Récolte ============================== */
  // Points de récolte placés au hasard au début de la partie : arbres (bois), rochers (pierre), buissons (baies)
  spawnNodes() {
    const H = GD.HARVEST, out = [];
    for (const k of GD.RES_IDS) {
      for (let i = 0; i < H.PER_KIND; i++) {
        const p = this.nodeSpot(out);
        if (!p) continue;
        const amt = Math.round(U.rand(H.AMOUNT[0], H.AMOUNT[1]));
        out.push({ id: out.length, res: k, x: p.x, y: p.y, amt, max: amt });
      }
    }
    this.run.nodes = out;
  }
  // Emplacement au hasard d'un point de récolte : hors du village, sans aller trop loin, loin des autres points
  // (les points vidés en attente de repousse comptent aussi)
  nodeSpot(others, self) {
    const er = (x, y) => Math.hypot((x - WORLD.CX) / 1.35, (y - WORLD.CY) / 0.85);
    for (let tries = 0; tries < 60; tries++) {
      const x = U.rand(90, WORLD.W - 90), y = U.rand(130, WORLD.H - 70);
      const e = er(x, y);
      if (e < 330 || e > 760) continue;
      if (others.some((n) => n !== self && (n.x - x) ** 2 + (n.y - y) ** 2 < 95 * 95)) continue;
      return { x: Math.round(x), y: Math.round(y) };
    }
    return null;
  }
  // Fin de manche : un point vidé depuis REGROW_WAVES manches repousse ailleurs, plein (même sorte, même numéro)
  respawnNodes() {
    const r = this.run, H = GD.HARVEST;
    for (const n of r.nodes) {
      if (n.gone === undefined || r.wave < n.gone + H.REGROW_WAVES) continue;
      const p = this.nodeSpot(r.nodes, n);
      if (!p) continue; // pas de place : on réessaiera à la fin de la manche suivante
      const amt = Math.round(U.rand(H.AMOUNT[0], H.AMOUNT[1]));
      Object.assign(n, p, { amt, max: amt });
      delete n.gone;
      this.fx(['puff', n.x, n.y]);
    }
  }

  // Chaque héros vivant récolte le point le plus proche à sa portée (récolte améliorée par les expéditions)
  updateHarvest(dt) {
    const r = this.run, H = GD.HARVEST;
    if (!r.nodes.length) return;
    // préparation (avant le début de la 1re manche) : on ne récolte pas encore
    if (!r.begun) { for (const h of this.heroes.values()) h.harvesting = -1; return; }
    for (const h of this.heroes.values()) {
      if (!h.alive || h.zombie) continue;
      let best = null, bd = H.RANGE * H.RANGE;
      for (const n of r.nodes) {
        if (n.amt <= 0) continue;
        const d = (n.x - h.x) ** 2 + (n.y - h.y) ** 2;
        if (d < bd) { bd = d; best = n; }
      }
      h.harvesting = best ? best.id : -1;
      if (!best) continue;
      const take = Math.min(best.amt, H.RATE * ((h.harvestMul && h.harvestMul[best.res]) || 1) * (this.phase === 'intermission' ? H.PAUSE_MUL : 1) * dt);
      best.amt -= take;
      this.addRes(best.res, take);
      h.runHarvest = (h.runHarvest || 0) + take;
      this.credit(h, 'hv', take);
      (h.runHarvestBy ||= {})[best.res] = (h.runHarvestBy[best.res] || 0) + take;
      h.hvFrac = (h.hvFrac || 0) + take;
      if (h.hvFrac >= 3) { h.hvFrac -= 3; this.fx(['hv', Math.round(h.x), Math.round(h.y) - 50, GD.RES_IDS.indexOf(best.res)]); }
      // point vidé : il repoussera ailleurs dans REGROW_WAVES manches (respawnNodes)
      if (best.amt <= 0) { best.amt = 0; if (best.gone === undefined) best.gone = r.wave; this.fx(['puff', best.x, best.y]); }
    }
  }

  // Vote « Vitalité de la nature » : chaque point récupère 30 % de ses ressources
  regrowNodes() {
    for (const n of this.run.nodes) { n.amt = Math.min(n.max, n.amt + n.max * GD.HARVEST.NATURE_REGROW); delete n.gone; }
  }
  natureNeeded() {
    const r = this.run;
    const left = r.nodes.reduce((s, n) => s + n.amt, 0), max = r.nodes.reduce((s, n) => s + n.max, 0);
    return max > 0 && left < max * 0.8;
  }

  /* ============================== Votes d'équipe ============================== */
  // Coût en ressources (objet { pierre, bois, baies }) au prochain niveau
  upgradeCost(id) { return GD.upgradeResCost(id, this.run.upgrades[id] || 0); }
  canAfford(id) { return GD.canPay(this.run.res, this.upgradeCost(id)); }

  // Premier vote : la spécialisation de la tour ; ensuite 2 de ses améliorations + Pacte de sang
  // (+ Vitalité de la nature, au hasard) (+ Résurrection s'il y a un mort)
  openVote() {
    const r = this.run;
    let opts;
    if (!r.towerSpec) opts = Object.keys(GD.TOWER_SPECS).map((k) => 'spec_' + k);
    else {
      const avail = Object.keys(UPGRADES).filter((id) => {
        const u = UPGRADES[id];
        return u.tower === r.towerSpec && r.upgrades[id] < u.max && (!u.needs || r.upgrades[u.needs] > 0);
      });
      // priorité aux améliorations abordables, puis les autres pour faire rêver
      const affordable = U.shuffle(avail.filter((id) => this.canAfford(id)));
      const others = U.shuffle(avail.filter((id) => !this.canAfford(id)));
      opts = [...affordable, ...others].slice(0, 2);
      // 3e choix : Résurrection s'il y a un mort, sinon parfois Vitalité de la nature, sinon Pacte de sang
      const dead = [...this.heroes.values()].some((h) => !h.alive);
      opts.push(dead ? 'revive' : this.natureNeeded() && Math.random() < GD.HARVEST.NATURE_CHANCE ? 'nature' : 'pact');
      // pas assez de ressources pour améliorer la tour : on peut aussi choisir d'économiser
      if (!opts.slice(0, 2).some((id) => this.canAfford(id))) opts.push('save');
    }
    r.vote = { options: opts, votes: new Map(), endsAt: null }; // se termine avec la manche
  }

  // fromChat : vote d'un spectateur du chat Twitch (sans héros)
  castVote(userId, opt, fromChat) {
    const v = this.run.vote;
    if (!v || (this.phase !== 'wave' && this.phase !== 'intermission') || !v.options.includes(opt)) return false;
    if (!fromChat && !this.heroes.has(userId)) return false;
    if (!this.canAfford(opt)) return false;
    v.votes.set(userId, opt);
    return true;
  }

  voteCounts() {
    const v = this.run.vote;
    const counts = {};
    if (!v) return counts;
    for (const o of v.options) counts[o] = 0;
    for (const o of v.votes.values()) counts[o] = (counts[o] || 0) + 1;
    return counts;
  }

  closeVote(silent) {
    const v = this.run.vote;
    if (!v) return;
    this.run.vote = null;
    if (silent) return;
    // (les bots et les recrues ne votent pas : seuls les joueurs et le chat Twitch décident)
    const counts = {};
    for (const o of v.votes.values()) counts[o] = (counts[o] || 0) + 1;
    // sans aucun vote : un choix au hasard (parmi ceux que l'équipe peut payer, jamais le Pacte de sang : il faut le vouloir)
    const payable = v.options.filter((o) => this.canAfford(o) && o !== 'pact');
    let best = payable.length ? U.pick(payable) : null, bestN = 0;
    for (const o of v.options) if ((counts[o] || 0) > bestN) { best = o; bestN = counts[o]; }
    if (!best) return '';
    this.applyUpgrade(best);
    // historique des choix de l'équipe : [amélioration, niveau atteint, manche]
    const r = this.run;
    r.history.push([best, r.upgrades[best] || 0, r.wave]);
    if (r.history.length > 10) r.history.shift();
    const u = UPGRADES[best];
    return `Vote : ${u ? u.icon + ' ' + u.name : best}`;
  }

  reviveHero(h) {
    h.alive = true; h.zombie = false; h.status = {};
    h.hp = Math.round(h.maxHp * GD.BALANCE.REVIVE_HP);
    const a = Math.random() * Math.PI * 2;
    h.x = WORLD.CX + Math.cos(a) * 90; h.y = WORLD.CY + 70 + Math.sin(a) * 30;
    this.fx(['revive', Math.round(h.x), Math.round(h.y)]);
  }

  // free : amélioration offerte (test admin)
  applyUpgrade(id, free) {
    const r = this.run;
    if (id === 'nature') {
      this.regrowNodes();
      r.upgrades.nature++;
      this.announce('🌱 Vitalité de la nature !', 'Les points de récolte repoussent');
      this.pushFeed('🌱 La nature reprend vie : les points de récolte repoussent.');
      return;
    }
    if (id === 'save') {
      r.upgrades.save++;
      this.pushFeed('🪙 L’équipe économise : les ressources restent de côté pour la prochaine amélioration.');
      return;
    }
    if (id === 'pact') {
      r.pactNext = true;
      this.pushFeed('💀 Pacte de sang accepté : la prochaine manche sera brutale !');
      return;
    }
    const cost = free ? {} : this.upgradeCost(id);
    if (!GD.canPay(r.res, cost)) return;
    const pay = () => { for (const [k, n] of Object.entries(cost)) r.res[k] -= n; };
    if (id === 'revive') {
      const dead = [...this.heroes.values()].filter((h) => !h.alive);
      if (!dead.length) return;
      pay();
      r.upgrades.revive++;
      const h = U.pick(dead);
      this.reviveHero(h);
      this.pushFeed(`💖 L’équipe réanime ${h.name} !`);
      return;
    }
    pay();
    r.upgrades[id]++;
    const u = UPGRADES[id];
    if (u.towerSpec) {
      r.towerSpec = u.towerSpec;
      this.announce(`${u.icon} ${u.name} !`, 'La tour se spécialise');
      this.pushFeed(`${u.icon} L’équipe choisit la ${u.name.toLowerCase()} !`);
    } else this.pushFeed(`${u.icon} ${u.name} niveau ${r.upgrades[id]} !`);
    if (id === 'df_keep') {
      const add = Math.max(1, Math.round(r.tower.max * GD.BALANCE.TOWER_KEEP_PCT));
      r.tower.max += add; r.tower.hp = Math.min(r.tower.max, r.tower.hp + add);
    }
    if (u.wall || id === 'so_wall' || id === 'df_stone') this.refreshWalls(id === 'df_stone' ? 1 : 0);
    for (const h of this.heroes.values()) this.refreshHero(h);
  }

  /* ============================== Boucle ============================== */
  start() {
    const dt = 1 / config.TICK_RATE;
    let acc = 0, snapAcc = 0, playerAcc = 0;
    let last = process.hrtime.bigint();
    this.loop = setInterval(() => {
      const now = process.hrtime.bigint();
      let el = Number(now - last) / 1e9;
      last = now;
      if (el > 0.25) el = 0.25;
      acc += el * (this.speed || 1); // x2 / x3 : plusieurs pas de simulation par intervalle
      // une erreur dans la simulation est journalisée sans faire tomber le serveur
      while (acc >= dt) {
        acc -= dt;
        try { this.tick(dt); } catch (e) {
          const now = Date.now();
          if (!this.lastErr || now - this.lastErr > 10000) { this.lastErr = now; console.error('Erreur de simulation :', e); }
        }
      }
      snapAcc += el; playerAcc += el;
      try {
        if (snapAcc >= 1 / config.SNAPSHOT_RATE) { snapAcc = 0; this.broadcastSnapshot(); }
        if (playerAcc >= 1 / config.PLAYER_RATE) { playerAcc = 0; this.broadcastPlayers(); }
      } catch (e) { console.error('Erreur d’envoi :', e.message); }
    }, 1000 / config.TICK_RATE);
  }

  tick(dt) {
    if (this.paused) return;
    this.time += dt;
    const r = this.run;
    // temps de jeu de la partie en cours (hors pause, s'arrête à la fin de la partie)
    if (this.phase === 'wave' || this.phase === 'intermission') r.playTime = (r.playTime || 0) + dt;
    this.updateBuildingPresence();
    this.mobHash.build(this.mobs);
    // Plaie maudite : tant qu'un boss est en vie, tous les soins des héros sont réduits
    this.bossHealMul = this.mobs.some((m) => m.boss && m.hp > 0) ? 1 - GD.BALANCE.BOSS_HEAL_CUT : 1;
    switch (this.phase) {
      case 'lobby':
        this.updateHeroes(dt);
        break;
      case 'intermission':
        r.timer -= dt;
        this.updateHeroes(dt);
        this.updateAllies(dt);
        this.updateHarvest(dt); // on peut aussi récolter pendant l'entracte
        this.updateProjectiles(dt);
        this.updateZones(dt);
        if (r.timer <= 0) {
          if (r.wave === 0 && r.auto && !this.autoFill()) break; // partie automatique annulée (personne)
          if (this.settings.autoNext || r.wave === 0) this.startWave(r.wave + 1);
          else r.timer = 0;
        }
        break;
      case 'wave':
        r.waveTime += dt;
        this.updateSpawns(dt);
        this.updateHeroes(dt);
        this.updateCombos(dt);
        this.updateAllies(dt);
        this.updateMobs(dt);
        this.updateTower(dt);
        this.updateHarvest(dt);
        this.updateBuildingSpecials(dt);
        this.updateProjectiles(dt);
        this.updateZones(dt);
        this.mobs = this.mobs.filter((m) => m.hp > 0);
        if (r.tower.hp <= 0) { r.tower.hp = 0; this.gameOver(); break; }
        if (!r.queue.length && !r.bossPending.length && !this.mobs.length) this.waveCleared();
        break;
      case 'gameover':
      case 'victory':
        // l'écran de fin reste affiché jusqu'à ce qu'un admin le valide (endRunAck), ou endDelay minutes au plus
        this.updateZones(dt);
        if (r.endAt && Date.now() >= r.endAt) this.endRunAck();
        break;
    }
  }

  updateTower(dt) {
    const r = this.run, t = r.tower, up = r.upgrades;
    const wscale = 1 + 0.08 * (r.wave - 1);
    const TX = WORLD.CX, TY = WORLD.CY - 90;
    const TR = this.twistVal('towerRange', 1); // brouillard : la tour tire moins loin
    // ---- tour d'attaque : grande arbalète (cible unique, boss et élites d'abord)
    if (up.at_bolt > 0) {
      t.boltT -= dt;
      if (t.boltT <= 0) {
        const tgt = this.nearestMob(TX, TY, 760 * TR, (m) => m.boss) || this.nearestMob(TX, TY, 700 * TR, (m) => m.elite) || this.nearestMob(TX, TY, 650 * TR);
        if (tgt) {
          t.boltT = 1.6 / (1 + 0.2 * (up.at_rate || 0));
          const big = tgt.boss || tgt.elite;
          const dmg = 18 * (1 + 0.5 * (up.at_bolt - 1)) * wscale * (big ? 1 + 0.3 * (up.at_sniper || 0) : 1);
          this.shoot({ kind: 'ballista', side: 'hero', x: TX, y: WORLD.CY - 165, target: tgt, dmg, speed: 820, extra: up.at_mark ? { markV: 0.1 * up.at_mark } : null });
        }
      }
    }
    // ---- tour de mage : sorts de zone
    const MT = GD.BALANCE.MAGE_TOWER; // sorts marqués tower: true → −40 % contre les boss (damageMob)
    const amp = 1 + MT.amp * (up.mg_amp || 0), rate = 1 - MT.rate * (up.mg_rate || 0);
    if (up.mg_fire > 0) {
      t.fireT -= dt;
      if (t.fireT <= 0) {
        const tgt = this.densestMob();
        if (tgt) {
          t.fireT = 6 * rate;
          this.shoot({ kind: 'fireball', side: 'hero', x: TX, y: TY, tx: tgt.x, ty: tgt.y, dmg: MT.fire * up.mg_fire * wscale * amp, speed: 520, explode: 110, tower: true, onHit: { burn: 4 * up.mg_fire * wscale, dur: 3 } });
        }
      }
    }
    if (up.mg_frost > 0) {
      t.frostT -= dt;
      const R = 170 + 30 * up.mg_frost;
      if (t.frostT <= 0 && this.mobsInRadius(WORLD.CX, WORLD.CY, R).length) {
        t.frostT = 8 * rate;
        this.fx(['nova', WORLD.CX, WORLD.CY, R]);
        for (const m of this.mobsInRadius(WORLD.CX, WORLD.CY, R)) {
          this.damageMob(m, 8 * up.mg_frost * wscale * amp, null, { tower: true, onHit: up.mg_frost >= 3 && !m.boss ? { freeze: 1 } : { slow: 0.4, dur: 2 } });
        }
      }
    }
    if (up.mg_lightning > 0) {
      t.zapT -= dt;
      if (t.zapT <= 0) {
        let cur = this.nearestMob(TX, TY, 600 * TR);
        if (cur) {
          t.zapT = 3 * rate;
          const hit = new Set();
          let px = TX, py = TY - 20;
          for (let k = 0; k < 1 + MT.bounce * up.mg_lightning && cur; k++) {
            hit.add(cur);
            this.fx(['zap', Math.round(px), Math.round(py), Math.round(cur.x), Math.round(cur.y - cur.size)]);
            px = cur.x; py = cur.y - cur.size;
            this.damageMob(cur, MT.zap * (1 + 0.3 * up.mg_lightning) * wscale * amp * (1 - MT.falloff) ** k, null, { tower: true });
            cur = this.nearestMob(px, py, 240, (m) => !hit.has(m));
          }
        }
      }
    }
    if (up.mg_meteor > 0) {
      t.meteorT -= dt;
      if (t.meteorT <= 0 && this.mobs.length) {
        t.meteorT = 15 * rate;
        for (let k = 0; k < 2 * up.mg_meteor; k++) {
          const m = U.pick(this.mobs);
          if (!m) break;
          this.shoot({ kind: 'meteor', side: 'hero', x: m.x + U.rand(-120, 120), y: m.y - 640, tx: m.x, ty: m.y, dmg: MT.meteor * wscale * amp, speed: 900, explode: 85, tower: true });
        }
      }
    }
    // ---- murets bénis (tour de soin) : petit soin des héros à côté
    if (up.so_wallheal > 0 && r.walls.length) {
      for (const h of this.heroes.values()) {
        if (!h.alive || h.hp >= h.maxHp) continue;
        if (r.walls.some((w) => w.hp > 0 && (w.x - h.x) ** 2 + (w.y - h.y) ** 2 < 70 * 70)) h.hp = Math.min(h.maxHp, h.hp + h.maxHp * 0.004 * up.so_wallheal * dt * this.bossHealMul);
      }
    }
  }

  // Remparts (défense : un côté par amélioration) et murets (soin : tout autour) — segments avec PV.
  // repair : part des PV max rendue (1 = réparation complète)
  refreshWalls(repair) {
    const r = this.run, W = GD.WALLS, up = r.upgrades;
    const wantSides = {};
    for (const [side] of Object.entries(W.SIDES)) {
      const lvl = up['df_wall_' + side] || 0;
      if (lvl) wantSides[side] = { kind: 'wall', lvl };
      else if (up.so_wall) wantSides[side] = { kind: 'muret', lvl: up.so_wall };
    }
    const scale = 1 + 0.06 * Math.max(0, r.wave - 1);
    for (const [side, w] of Object.entries(wantSides)) {
      const base = W.HP[w.kind] * (1 + 0.5 * (w.lvl - 1)) * scale * (w.kind === 'wall' ? 1 + 0.3 * (up.df_stone || 0) : 1);
      for (let da = -W.SPAN; da <= W.SPAN; da += W.STEP) {
        const a = W.SIDES[side] + da;
        let seg = r.walls.find((x) => x.side === side && x.a === a && x.kind === w.kind);
        if (!seg) {
          const rad = (a * Math.PI) / 180;
          seg = { side, a, kind: w.kind, x: WORLD.CX + Math.cos(rad) * W.D * 1.35, y: WORLD.CY + Math.sin(rad) * W.D * 0.85, hp: 0, max: 1 };
          r.walls.push(seg);
          seg.hp = base; // nouveau segment : PV pleins
        }
        const ratio = seg.max > 0 ? seg.hp / seg.max : 1;
        seg.max = Math.round(base);
        seg.hp = Math.min(seg.max, Math.max(0, ratio * seg.max) + seg.max * (repair || 0));
      }
    }
    // tours d'angle : avec la Pierre taillée, entre deux remparts voisins (ferme le passage des angles)
    if (up.df_stone) {
      for (const [c, [s1, s2, a]] of Object.entries(W.CORNERS)) {
        const l1 = up['df_wall_' + s1] || 0, l2 = up['df_wall_' + s2] || 0;
        if (!l1 || !l2) continue;
        const base = W.HP.corner * (1 + 0.5 * (Math.min(l1, l2) - 1)) * scale * (1 + 0.3 * up.df_stone);
        let seg = r.walls.find((x) => x.side === c && x.kind === 'corner');
        if (!seg) {
          const rad = (a * Math.PI) / 180;
          seg = { side: c, a, kind: 'corner', x: WORLD.CX + Math.cos(rad) * W.D * 1.35, y: WORLD.CY + Math.sin(rad) * W.D * 0.85, hp: base, max: base };
          r.walls.push(seg);
        }
        const ratio = seg.max > 0 ? seg.hp / seg.max : 1;
        seg.max = Math.round(base);
        seg.hp = Math.min(seg.max, Math.max(0, ratio * seg.max) + seg.max * (repair || 0));
      }
    }
  }

  // Segment de rempart qui barre la route d'un monstre de corps à corps vers sa destination
  // distance au centre dans le repère elliptique des remparts
  wallR(x, y) { return Math.hypot((x - WORLD.CX) / 1.35, (y - WORLD.CY) / 0.85); }
  // segment de rempart intact dans la direction d'un point (null : pas de rempart de ce côté, ou il est détruit)
  wallAt(x, y) {
    const W = GD.WALLS, a = ((Math.atan2((y - WORLD.CY) / 0.85, (x - WORLD.CX) / 1.35) * 180) / Math.PI + 360) % 360;
    for (const w of this.run.walls) {
      if (w.hp <= 0) continue;
      if (Math.abs(((a - w.a + 540) % 360) - 180) <= W.STEP / 2 + 1) return w;
    }
    return null;
  }
  wallBlocking(m, tx, ty) {
    if (!this.run.walls.length) return null;
    const W = GD.WALLS;
    if (this.wallR(m.x, m.y) < W.D - 4 || this.wallR(tx, ty) > W.D) return null; // déjà à l'intérieur, ou destination à l'extérieur
    return this.wallAt(m.x, m.y);
  }

  /* ============================== Combat générique ============================== */
  fx(e) { this.events.push(e); }

  announce(title, sub) { this.fx(['announce', title, sub || '']); }

  pushFeed(text) {
    this.feed.push({ t: Date.now(), text });
    if (this.feed.length > 30) this.feed.shift();
    this.fx(['feed', text]);
  }

  nearestMob(x, y, r, filter) {
    let best = null, bd = r * r;
    for (const m of this.mobs) {
      if (m.hp <= 0 || (filter && !filter(m))) continue;
      const d = (m.x - x) ** 2 + (m.y - y) ** 2;
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  mobsInRadius(x, y, r) { return this.mobHash.query(x, y, r + 40).filter((m) => m.hp > 0 && (m.x - x) ** 2 + (m.y - y) ** 2 <= (r + m.size) ** 2); }

  densestMob() {
    let best = null, bn = 0;
    for (let i = 0; i < this.mobs.length; i += Math.max(1, (this.mobs.length / 40) | 0)) {
      const m = this.mobs[i];
      const n = this.mobsInRadius(m.x, m.y, 90).length;
      if (n > bn) { bn = n; best = m; }
    }
    return best;
  }

  shoot(o) {
    const p = {
      kind: o.kind, side: o.side, x: o.x, y: o.y, dmg: o.dmg, speed: o.speed || 500,
      target: o.target || null, pierce: o.pierce || 1, hit: new Set(), life: o.life || 3,
      owner: o.owner || null, onHit: o.onHit || null, explode: o.explode || 0, crit: o.crit || false,
      tx: o.tx, ty: o.ty, radius: o.radius || 14, extra: o.extra || null, from: o.from || null, tower: !!o.tower
    };
    const tx = o.target ? o.target.x : o.tx, ty = o.target ? o.target.y : o.ty;
    const a = o.angle !== undefined ? o.angle : Math.atan2(ty - o.y, tx - o.x);
    p.vx = Math.cos(a) * p.speed; p.vy = Math.sin(a) * p.speed;
    if (o.kind === 'rock' || o.kind === 'fireball') p.life = Math.hypot(tx - o.x, ty - o.y) / p.speed;
    if (o.homing === false) p.target = null;
    // tir d'un monstre depuis l'extérieur des remparts : arrêté par le premier segment intact qu'il traverse (retour joueur)
    if (o.side === 'mob' && this.run && this.run.walls && this.run.walls.length && this.wallR(o.x, o.y) > GD.WALLS.D) p.out = true;
    this.projectiles.push(p);
    return p;
  }

  updateProjectiles(dt) {
    const keep = [];
    for (const p of this.projectiles) {
      p.life -= dt;
      if (p.target && p.target.hp > 0 && !p.target.dead) {
        const a = Math.atan2(p.target.y - p.y, p.target.x - p.x);
        p.vx = Math.cos(a) * p.speed; p.vy = Math.sin(a) * p.speed;
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
      let done = false;
      if (p.explode && p.life <= 0) {
        this.explode(p);
        continue;
      }
      if (p.side === 'hero' && !p.explode) {
        const hits = this.mobHash.query(p.x, p.y, 60);
        for (const m of hits) {
          if (m.hp <= 0 || p.hit.has(m) || (m.x - p.x) ** 2 + (m.y - p.y) ** 2 > (m.size + p.radius) ** 2) continue;
          p.hit.add(m);
          this.damageMob(m, p.dmg, p.owner, { crit: p.crit, onHit: p.onHit, kind: p.kind, extra: p.extra });
          if (p.hit.size >= p.pierce) { done = true; break; }
        }
      } else if (p.side === 'mob') {
        // tir venu de l'extérieur qui franchit la ligne des remparts : le segment intact le prend (sinon il passe par la brèche)
        if (p.out && this.wallR(p.x, p.y) <= GD.WALLS.D) {
          p.out = false;
          const w = this.wallAt(p.x, p.y);
          if (w) {
            w.hp -= p.dmg; done = true;
            if (w.hp <= 0) { w.hp = 0; this.fx(['bdestroy', Math.round(w.x), Math.round(w.y)]); }
          }
        }
        // touche héros / invocations / tour
        if (!done) for (const h of this.heroes.values()) {
          if (!h.alive || (h.x - p.x) ** 2 + (h.y - p.y) ** 2 > 18 * 18) continue;
          if (p.from) h.lastHitBy = p.from;
          this.damageHero(h, p.dmg, p.onHit);
          done = true; break;
        }
        if (!done) for (const a of this.allies) {
          if (a.hp <= 0 || (a.x - p.x) ** 2 + (a.y - p.y) ** 2 > (a.size + 6) ** 2) continue;
          this.damageAlly(a, p.dmg); done = true; break;
        }
        if (!done) for (const b of this.run.buildings) {
          if (b.hp <= 0 || (b.x - p.x) ** 2 + (b.y - p.y) ** 2 > b.size ** 2) continue;
          this.damageBuilding(b, p.dmg); done = true; break;
        }
        if (!done && (p.x - WORLD.CX) ** 2 + (p.y - WORLD.CY) ** 2 < WORLD.TOWER_R ** 2) {
          this.damageTower(p.dmg); done = true;
        }
      }
      if (done || p.life <= 0 || p.x < -WORLD.SPAWN_MX - 100 || p.y < -WORLD.SPAWN_MY - 100 || p.x > WORLD.W + WORLD.SPAWN_MX + 100 || p.y > WORLD.H + WORLD.SPAWN_MY + 100) continue;
      keep.push(p);
    }
    this.projectiles = keep;
  }

  explode(p) {
    this.fx(['boom', p.x, p.y, p.explode, p.kind === 'fireball' ? 1 : 0]);
    for (const m of this.mobsInRadius(p.x, p.y, p.explode)) this.damageMob(m, p.dmg, p.owner, { onHit: p.onHit, kind: p.kind, tower: p.tower });
  }

  updateZones(dt) {
    for (const z of this.zones) {
      z.t -= dt;
      if (z.kind === 'poison' && z.t > 0) {
        z.tick = (z.tick || 0) - dt;
        if (z.tick <= 0) {
          z.tick = 0.5;
          for (const h of this.heroes.values()) if (h.alive && (h.x - z.x) ** 2 + (h.y - z.y) ** 2 < z.r * z.r) this.applyStatus(h, { poison: z.dps, dur: 2 });
        }
      }
      if (HAZARD_KINDS.includes(z.kind)) this.hazardTick(z, dt);
      if (z.owner && z.t > 0) this.heroZoneTick(z, dt);
      if (z.t <= 0 && z.onEnd) { const f = z.onEnd; z.onEnd = null; f(); }
    }
    this.zones = this.zones.filter((z) => z.t > 0);
  }

  /*
   * Zones dangereuses du biome : apparaissent au hasard sur les tuiles du biome correspondant
   * (glace = ralentit, poison et lave = perte de PV périodique), sans se chevaucher.
   */
  spawnHazards(w) {
    this.zones = this.zones.filter((z) => !HAZARD_KINDS.includes(z.kind));
    const B = GD.BALANCE;
    const want = Math.min(B.HAZARD_MAX, (GD.MODES[this.run.mode] || GD.MODES.classic).hazardMax, Math.floor(B.HAZARD_BASE + this.eqWave(w) * B.HAZARD_PER_WAVE));
    const KIND = { frost: 'ice', poison: 'toxic', fire: 'lava' };
    const placed = [];
    const avoid = [{ x: WORLD.CX, y: WORLD.CY, r: 190 }, ...this.run.buildings.map((b) => ({ x: b.x, y: b.y, r: 60 }))];
    for (let tries = 0; tries < 400 && placed.length < want; tries++) {
      const r = U.rand(55, 105);
      const x = U.rand(70 + r, WORLD.W - 70 - r), y = U.rand(60 + r, WORLD.H - 60 - r);
      const biome = Terrain.tileBiome(Math.floor(x / WORLD.TILE), Math.floor(y / WORLD.TILE), this.terrain, this.run.seed);
      const kind = KIND[biome];
      if (!kind) continue;
      if ([...avoid, ...placed].some((o) => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r + 20) ** 2)) continue;
      placed.push({ kind, x, y, r, t: 999, tick: kind === 'toxic' ? B.HAZARD_POISON_EVERY : B.HAZARD_LAVA_EVERY });
    }
    this.zones.push(...placed);
  }

  hazardTick(z, dt) {
    const B = GD.BALANCE;
    z.t = 999;
    const inside = [];
    for (const h of this.heroes.values()) if (h.alive && (h.x - z.x) ** 2 + ((h.y - z.y) / 0.6) ** 2 < z.r * z.r) inside.push(h);
    if (z.kind === 'ice') { for (const h of inside) this.applyStatus(h, { slow: B.HAZARD_ICE_SLOW, dur: 0.3 }); return; }
    z.tick -= dt;
    if (z.tick > 0) return;
    const lava = z.kind === 'lava';
    z.tick = lava ? B.HAZARD_LAVA_EVERY : B.HAZARD_POISON_EVERY;
    for (const h of inside) {
      const n = h.maxHp * (lava ? B.HAZARD_LAVA_PCT : B.HAZARD_POISON_PCT);
      this.damageHero(h, n, null, true);
      this.fx(['num', Math.round(h.x), Math.round(h.y - 30), Math.max(1, Math.round(n)), lava ? 3 : 4]);
    }
  }

  // Zones posées par les héros (trappeur, alchimiste)
  heroZoneTick(z, dt) {
    const o = z.owner;
    if (z.kind === 'trap') {
      // piège à mâchoires : se referme sur le premier monstre qui passe
      const m = this.mobsInRadius(z.x, z.y, z.r)[0];
      if (!m) return;
      const T = CLASSES[o.cls].traps || { root: 2, mult: 3 };
      const root = T.root + ((o.mods && o.mods.trapRoot) || 0);
      this.damageMob(m, o.dmg * T.mult * this.dmgMul(o), o, { onHit: m.boss ? { slow: 0.6, dur: root } : { freeze: root } });
      this.fx(['snap', Math.round(z.x), Math.round(z.y)]);
      z.t = 0;
      return;
    }
    z.tick = (z.tick || 0) - dt;
    if (z.tick > 0) return;
    if (z.kind === 'thorns') {
      z.tick = 0.5;
      for (const m of this.mobsInRadius(z.x, z.y, z.r)) this.applyStatus(m, { slow: 0.6, dur: 0.7 }); // ralentit seulement
    } else if (z.kind === 'acid') {
      z.tick = 1;
      for (const m of this.mobsInRadius(z.x, z.y, z.r)) { this.addVenom(m, o, 3); m.status.acid = { t: 1.5, v: 0.3 }; }
    }
  }

  // Ajoute des doses de venin (alchimiste)
  addVenom(m, h, n) {
    const c = CLASSES[h.cls].venom;
    if (!c || m.hp <= 0) return;
    const mods = h.mods || {};
    const prev = m.status.venom && m.status.venom.t > 0 ? m.status.venom.n : 0;
    // by : le venin compte pour l'alchimiste (MVP, éliminations), même si un autre héros frappe le monstre ensuite
    m.status.venom = { n: Math.min(c.max + (mods.venomMax || 0), prev + n), dps: h.dmg * c.pct * (1 + (mods.venomMul || 0)), t: c.dur, boss: c.boss, by: h };
    m.lastHitBy = h;
  }

  inSmoke(x, y) {
    for (const z of this.zones) if (z.kind === 'smoke' && (x - z.x) ** 2 + (y - z.y) ** 2 < z.r * z.r) return true;
    return false;
  }

  applyStatus(u, oh) {
    if (!oh) return;
    const s = u.status;
    // Purification (tour de soin) : poison et brûlure plus courts sur les héros
    if (u.cls && (oh.poison || oh.burn) && this.run.upgrades.so_cleanse) oh = { ...oh, dur: (oh.dur || 3) * (1 - 0.25 * this.run.upgrades.so_cleanse) };
    if (oh.slow) s.slow = { v: Math.max(oh.slow, s.slow && s.slow.t > 0 ? s.slow.v : 0), t: oh.dur || 1.5 };
    if (oh.freeze) s.freeze = { t: oh.freeze };
    if (oh.poison) s.poison = { dps: Math.max(oh.poison, s.poison && s.poison.t > 0 ? s.poison.dps : 0), t: oh.dur || 3 };
    if (oh.burn) s.burn = { dps: Math.max(oh.burn, s.burn && s.burn.t > 0 ? s.burn.dps : 0), t: oh.dur || 3 };
  }

  // Applique les dégâts sur la durée, renvoie le multiplicateur de vitesse
  tickStatus(u, dt, dmgFn) {
    const s = u.status;
    let speed = 1;
    if (s.freeze) { s.freeze.t -= dt; if (s.freeze.t <= 0) delete s.freeze; else speed = 0; }
    if (s.slow) { s.slow.t -= dt; if (s.slow.t <= 0) delete s.slow; else speed *= 1 - s.slow.v; }
    if (s.poison) { s.poison.t -= dt; dmgFn(s.poison.dps * dt, 'poison'); if (s.poison.t <= 0) delete s.poison; }
    if (s.burn) { s.burn.t -= dt; dmgFn(s.burn.dps * dt, 'burn'); if (s.burn.t <= 0) delete s.burn; }
    // venin de l'alchimiste : doses cumulées, renforcé contre les boss
    if (s.venom) { s.venom.t -= dt; dmgFn(s.venom.n * s.venom.dps * (u.boss ? s.venom.boss : 1) * dt, 'poison', s.venom.by); if (s.venom.t <= 0) delete s.venom; }
    for (const k of ['mark', 'acid', 'blind', 'charm']) if (s[k]) { s[k].t -= dt; if (s[k].t <= 0) delete s[k]; }
    return speed;
  }

  buildingOfHero(h) { return this.run.buildings.find((b) => b.owners.includes(h.id)) || null; }

  /*
   * Habitations : une par héros, du type de sa classe, au maximum BUILDINGS_PER_CLASS par classe.
   * Au-delà, le joueur partage l'habitation la moins occupée de sa classe : leurs PV fusionnent
   * (chaque occupant apporte BUILDING_HP). Elles sont placées au hasard (classes mélangées).
   */
  updateBuildingPresence() {
    const r = this.run, B = GD.BALANCE;
    let changed = false;
    // départs (ou changements de classe) : l'habitation perd la part de PV de l'occupant
    for (const b of r.buildings) {
      const before = b.owners.length;
      b.owners = b.owners.filter((id) => { const h = this.heroes.get(id); return h && GD.familyOf(h.cls) === b.family; });
      if (b.owners.length !== before) { changed = true; if (b.owners.length) this.recomputeBuilding(b, false); }
    }
    if (changed) r.buildings = r.buildings.filter((b) => b.owners.length);
    // une place s'est libérée dans une classe : un occupant d'une habitation partagée récupère la sienne
    for (const family of new Set(r.buildings.map((b) => b.family))) {
      const mine = r.buildings.filter((b) => b.family === family);
      const shared = mine.find((b) => b.owners.length > 1);
      if (shared && mine.length < B.BUILDINGS_PER_CLASS) {
        shared.owners.pop();
        this.recomputeBuilding(shared, false);
      }
    }
    const housed = new Set(r.buildings.flatMap((b) => b.owners));
    if (housed.size === this.heroes.size) return;
    for (const h of this.heroes.values()) {
      if (housed.has(h.id)) continue;
      const family = GD.familyOf(h.cls);
      const mine = r.buildings.filter((b) => b.family === family);
      if (mine.length >= B.BUILDINGS_PER_CLASS) {
        // partage : l'habitation la moins occupée de sa classe, ses PV augmentent
        const b = mine.sort((x, y) => x.owners.length - y.owners.length || y.hp / y.max - x.hp / x.max)[0];
        b.owners.push(h.id);
        this.recomputeBuilding(b, true);
        this.fx(['bbuild', Math.round(b.x), Math.round(b.y)]);
        continue;
      }
      const def = GD.BUILDINGS.find((x) => x.family === family) || GD.BUILDINGS[1];
      const pos = GD.placeBuilding(family, r.buildings);
      const variant = GD.BUILDING_VARIANTS[h.cls];
      const b = { id: this.nid++, owners: [h.id], family, variant: variant ? variant.key : null, name: variant ? variant.name : def.name, ...pos, hp: 0, max: 0, size: 28, isBuilding: true, special: 0, fireT: 1, trapT: 0 };
      this.recomputeBuilding(b, true);
      r.buildings.push(b);
      if (this.phase !== 'lobby') this.fx(['bbuild', Math.round(b.x), Math.round(b.y)]);
    }
  }

  /*
   * PV max = somme des PV de chaque occupant (améliorations « Murs renforcés » comprises).
   * gain = true : les PV ajoutés sont aussi soignés (nouvel occupant, amélioration achetée) ;
   * sinon les PV restent proportionnels (départ d'un occupant). Une habitation détruite le reste.
   */
  recomputeBuilding(b, gain) {
    const profiles = b.owners.map((id) => this.statsProfile(this.heroes.get(id)));
    const newMax = profiles.reduce((a, p) => a + GD.houseHp(p), 0);
    if (gain) { if (b.hp > 0 || b.max === 0) b.hp = Math.min(newMax, b.hp + Math.max(0, newMax - b.max)); }
    else b.hp = b.max > 0 ? (b.hp * newMax) / b.max : newMax;
    b.max = newMax;
    // soin = moyenne des occupants (pas de double soin) ; spéciale = meilleur niveau des occupants
    b.heal = profiles.reduce((a, p) => a + GD.houseHeal(p), 0) / Math.max(1, profiles.length);
    b.special = Math.max(0, ...profiles.map((p) => GD.houseSpecial(p, b.family)));
  }

  // Effets des habitations : la tour de guet tire, le repaire ralentit (selon l'amélioration spéciale)
  updateBuildingSpecials(dt) {
    const S = GD.HOUSE_SPECIALS;
    for (const b of this.run.buildings) {
      if (b.hp <= 0 || !b.special) continue;
      if (b.family === 'archer') {
        b.fireT -= dt;
        if (b.fireT > 0) continue;
        const t = this.nearestMob(b.x, b.y, 340);
        if (!t) continue;
        b.fireT = Math.max(1.2, 2.6 - 0.25 * b.special);
        const owner = this.heroes.get(b.owners[0]);
        this.shoot({ kind: 'arrow', side: 'hero', x: b.x, y: b.y - 40, target: t, dmg: 3 * b.special * (1 + 0.08 * (this.run.wave - 1)), speed: 700, owner });
      } else if (b.family === 'assassin') {
        b.trapT -= dt;
        if (b.trapT > 0) continue;
        b.trapT = 0.5;
        for (const m of this.mobsInRadius(b.x, b.y, 120)) this.applyStatus(m, { slow: S.assassin.per * b.special, dur: 0.8 });
      }
    }
  }

  ownersLabel(b) {
    const names = b.owners.map((id) => (this.heroes.get(id) || {}).name).filter(Boolean);
    return names.length <= 2 ? names.join(' et ') : `${names[0]}, ${names[1]} et ${names.length - 2} autre(s)`;
  }

  damageBuilding(b, n) {
    if (b.hp <= 0) return;
    b.hp -= n;
    if (b.hp <= 0) {
      b.hp = 0;
      this.fx(['bdestroy', Math.round(b.x), Math.round(b.y)]);
      const who = this.ownersLabel(b);
      this.pushFeed(`🔥 ${b.name} de ${who} détruite ! ${b.owners.length > 1 ? 'Ils ne pourront' : 'Il ne pourra'} plus s’y soigner.`);
    }
  }

  damageTower(n) {
    const t = this.run.tower;
    t.hp -= n;
    t.lastHit = this.time;
  }

  edgePoint(angle) {
    // point sur le bord de la vue dézoomée du stream (dans la brume, juste à l'extérieur) dans une direction donnée
    const cx = WORLD.CX, cy = WORLD.CY, mx = WORLD.SPAWN_MX + 20, my = WORLD.SPAWN_MY + 20;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const tx = dx !== 0 ? (dx > 0 ? (WORLD.W + mx - cx) / dx : (-mx - cx) / dx) : Infinity;
    const ty = dy !== 0 ? (dy > 0 ? (WORLD.H + my - cy) / dy : (-my - cy) / dy) : Infinity;
    const t = Math.min(tx, ty);
    return { x: cx + dx * t, y: cy + dy * t };
  }

  /* ============================== Réseau ============================== */
  rosterPayload() {
    const out = [];
    for (const h of this.heroes.values()) out.push({ n: h.nid, name: h.name, cls: h.cls, lvl: h.level, look: h.look, gear: h.gear, bot: h.isBot, mt: h.mounted ? 1 : 0, pt: h.petLook || undefined, tt: h.title || undefined, cs: h.cos || undefined });
    return { v: this.rosterVersion, heroes: out };
  }

  snapshot() {
    const r = this.run;
    const round = (v) => Math.round(v);
    const heroes = [];
    for (const h of this.heroes.values()) {
      let f = 0;
      if (!h.alive) f |= HF.DEAD;
      if (h.alive && this.isInvisible(h)) f |= HF.STEALTH;
      if (h.zombie) f |= HF.ZOMBIE;
      if (h.attackAnim > 0) f |= HF.ATTACK;
      if (h.buffs.fury > 0 || h.buffs.frenzy > 0) f |= HF.FURY;
      if (h.buffs.song > 0) f |= HF.SONG;
      if (h.buffs.anthem > 0) f |= HF.ANTHEM;
      if (h.buffs.shield > 0) f |= HF.SHIELD;
      if (h.status.slow || h.status.freeze) f |= HF.SLOW;
      if (h.status.poison) f |= HF.POISON;
      if (h.status.burn) f |= HF.BURN;
      if (h.ult >= 1 && CLASSES[h.cls].ult) f |= HF.ULT;
      if (h.dashing || h.dodge) f |= HF.DASH;
      if (h.ctl) f |= HF.MANUAL;
      heroes.push([h.nid, round(h.x), round(h.y), Math.ceil((100 * h.hp) / h.maxHp), f, Math.round(h.facing * 100), h.level]);
    }
    const mobs = this.mobs.map((m) => {
      let f = 0;
      if (m.elite) f |= MF.ELITE;
      if (m.boss) f |= MF.BOSS;
      if (m.attackAnim > 0) f |= MF.ATTACK;
      if (m.status.slow) f |= MF.SLOW;
      if (m.status.freeze) f |= MF.FROZEN;
      if (m.status.poison || m.status.venom) f |= MF.POISON;
      if (m.status.charm) f |= MF.CHARM;
      if (m.status.mark || m.status.acid) f |= MF.MARK;
      if (m.status.blind) f |= MF.BLIND;
      if (m.status.burn) f |= MF.BURN;
      if (m.charging || m.casting) f |= MF.CHARGE;
      if (m.phase2) f |= MF.ENRAGE;
      return [m.nid, MOB_INDEX[m.type], round(m.x), round(m.y), Math.ceil((100 * m.hp) / m.maxHp), f, Math.round(m.facing * 100)];
    });
    const allies = this.allies.map((a) => [a.nid, MOB_INDEX[a.type], round(a.x), round(a.y), Math.ceil((100 * a.hp) / a.maxHp), (a.attackAnim > 0 ? 4 : 0) | (a.zombieOwner ? 1 : 0) | (a.charmed ? 2 : 0), Math.round(a.facing * 100)]);
    const proj = this.projectiles.map((p) => [PROJ_INDEX[p.kind], round(p.x), round(p.y), Math.round(Math.atan2(p.vy, p.vx) * 100)]);
    // zones : [sorte, x, y, r, reste ×10, x2, y2] ; attaques annoncées : + [durée ×10, élément]
    // (anneau : x2 = rayon intérieur ; souffle : x2 = direction ×100, y2 = demi-angle ×100 ; fissures : x2 = angle ×100, y2 = demi-largeur)
    const zones = this.zones.map((z) => {
      const row = [ZONE_INDEX[z.kind], round(z.x), round(z.y), round(z.r), Math.round(z.t * 10), z.x2 !== undefined ? round(z.x2) : 0, z.y2 !== undefined ? round(z.y2) : 0];
      if (z.d) {
        if (z.kind === 'tring') row[5] = round(z.ri);
        else if (z.kind === 'tcone') { row[5] = round(z.a * 100); row[6] = round(z.half * 100); }
        else if (z.kind === 'tcross') { row[5] = round(z.a * 100); row[6] = round(z.w); }
        row.push(Math.round(z.d * 10), z.el || 0);
      }
      return row;
    });
    // boss : [type, PV ‰, PV, PV max, phase (1 ou 2)]
    const bosses = this.mobs.filter((m) => m.boss).map((m) => [MOB_INDEX[m.type], Math.ceil((1000 * m.hp) / m.maxHp), Math.ceil(m.hp), Math.ceil(m.maxHp), m.phase2 ? 2 : 1]);
    const ev = this.events;
    this.events = [];
    this.numBudget = 0;
    return {
      t: Math.round(this.time * 1000), ph: this.phase, ps: this.paused ? 1 : 0, sp: this.speed, gt: Math.floor(r.playTime || 0), w: r.wave,
      tw: [Math.ceil(r.tower.hp), r.tower.max], rs: GD.RES_IDS.map((k) => Math.floor(r.res[k] || 0)), up: r.upgrades, ts: r.towerSpec || '',
      // points de récolte : [x, y, sorte (index de RES_IDS), reste en %]
      rn: r.nodes.map((n) => [n.x, n.y, GD.RES_IDS.indexOf(n.res), Math.ceil((100 * n.amt) / n.max)]),
      // remparts : [x, y, PV % (0 = détruit), 1 = muret, angle]
      wl: r.walls.map((w) => [Math.round(w.x), Math.round(w.y), w.hp > 0 ? Math.max(1, Math.ceil((100 * w.hp) / w.max)) : 0, w.kind === 'muret' ? 1 : w.kind === 'corner' ? 2 : 0, w.a]),
      left: this.mobs.length + r.queue.length + r.bossPending.length,
      timer: Math.ceil(r.timer), seed: r.seed, tv: this.terrainVersion, ter: this.terrain, rv: this.rosterVersion,
      vote: r.vote ? { o: r.vote.options, c: this.voteCounts(), cost: Object.fromEntries(r.vote.options.map((o) => [o, this.upgradeCost(o)])) } : null,
      pact: r.pactActive ? 1 : r.pactNext ? 2 : 0,
      // habitations : [index du type, x, y, PV %, nids des occupants]
      era: GD.eraFor(r.mode, Math.max(1, r.wave)).name, mi: this.modeInfo(),
      bd: r.buildings.map((b) => [BUILDING_INDEX[b.family], Math.round(b.x), Math.round(b.y), Math.ceil((100 * b.hp) / b.max), b.owners.map((id) => (this.heroes.get(id) || {}).nid), b.variant || 0]),
      uh: (r.history || []).slice(-3), sc: this.settings.streamChat === false ? 0 : 1, mu: this.settings.streamMusic === false ? 0 : 1,
      fe: (this.phase === 'gameover' || this.phase === 'victory') && r.endAt ? Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000)) : 0,
      jn: this.canJoin() ? (Number.isFinite(r.joinUntil) ? Math.ceil((r.joinUntil - Date.now()) / 1000) : -1) : 0,
      bosses, h: heroes,
      res: (this.phase === 'gameover' || this.phase === 'victory') && r.results ? r.results.slice(0, 12).map((x) => [x.name, x.cls, x.kills, x.xp, x.gold, x.glacons, x.levels, GD.RES_IDS.map((k) => (x.harvest || {})[k] || 0)]) : undefined,
      // moments forts de la partie (écran de fin) et MVP de la manche (entracte) : [manche, [pseudo, classe, valeur] ou 0 par catégorie]
      hl: (this.phase === 'gameover' || this.phase === 'victory') && r.highlights && r.highlights.length ? r.highlights : undefined,
      mv: this.phase === 'intermission' && this.mvp && this.mvp.w === r.wave ? [this.mvp.w, this.mvp.list] : undefined,
      m: mobs, a: allies, p: proj, z: zones, e: ev
    };
  }

  broadcastSnapshot() {
    const snap = this.snapshot();
    this.io.to('stream').emit('snap', snap);
    if (this.lastRosterSent !== this.rosterVersion) {
      this.lastRosterSent = this.rosterVersion;
      this.io.to('stream').emit('roster', this.rosterPayload());
    }
  }

  // planning des lancements automatiques, pour l'en-tête de la page joueur (fenêtre « Planning des batailles »)
  planInfo() {
    const s = this.settings, every = Number(s.twistEvery) || 0;
    return {
      plan: GD.sanitizePlan(s.autoPlan),
      wait: { quick: Number(s.autoWait) || 0, classic: Number(s.autoWaitClassic) || 0 },
      twistNext: every > 0 && ((s.autoCount || 0) + 1) % every === 0
    };
  }

  publicRunInfo() {
    const r = this.run;
    return {
      phase: this.phase, paused: this.paused, speed: this.speed, wave: r.wave, cleared: r.cleared, timer: Math.ceil(r.timer),
      tower: { hp: Math.ceil(r.tower.hp), max: r.tower.max }, res: this.resStock(), resEarned: Object.fromEntries(GD.RES_IDS.map((k) => [k, Math.floor(r.resEarned[k])])),
      upgrades: r.upgrades, towerSpec: r.towerSpec, heroes: this.heroes.size, history: (r.history || []).slice(-3), deaths: (r.deaths || []).slice(-10), mobs: this.mobs.length + r.queue.length + r.bossPending.length,
      canJoin: this.canJoin(), joinEndsAt: Number.isFinite(r.joinUntil) ? r.joinUntil : null,
      voting: !!r.vote, nextVote: this.nextVoteWave(), voteEvery: this.voteEvery(),
      pact: r.pactActive ? 'active' : r.pactNext ? 'next' : null, era: GD.eraFor(r.mode, Math.max(1, r.wave)).name, ...this.modeInfo(),
      // lancements automatiques (heure de Paris) : planning [{ at: 'HH:MM', mode }], inscriptions (s) par mode,
      // et si la prochaine partie automatique aura un modificateur (une sur twistEvery, lequel reste une surprise)
      daily: this.settings.dailyStart ? this.planInfo() : null, slot: r.slot || null,
      endsIn: (this.phase === 'gameover' || this.phase === 'victory') && r.endAt ? Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000)) : null
    };
  }

  // Contrôle manuel (page /stream) : prendre / rendre la main ; renvoie une erreur ou null
  setControl(userId, on) {
    const h = this.heroes.get(userId);
    if (!h || h.isBot) return 'Ton héros n’est pas dans la bataille.';
    if (!on) { if (h.ctl) { h.ctl = null; h.dodge = null; this.rosterVersion++; } return null; }
    if (!h.alive) return 'Ton héros est tombé.';
    if (!h.ctl) h.ctl = { mx: 0, my: 0, ax: NaN, ay: NaN, fire: false, dodge: false, ult: false, auto: false, at: this.time };
    return null;
  }
  // commandes du joueur (bornées) : déplacement mx, my ∈ [-1, 1], visée ax, ay (coordonnées de la carte), fire, dodge, ult
  controlInput(userId, i) {
    const h = this.heroes.get(userId);
    if (!h || !h.ctl || !i || typeof i !== 'object') return;
    const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : 0);
    const k = h.ctl, margin = 400;
    k.mx = num(i.mx, -1, 1); k.my = num(i.my, -1, 1);
    if (Number.isFinite(+i.ax) && Number.isFinite(+i.ay)) { k.ax = num(i.ax, -margin, WORLD.W + margin); k.ay = num(i.ay, -margin, WORLD.H + margin); }
    k.fire = !!i.fire;
    k.auto = !!i.auto; // attaque automatique : seulement sur téléphone (sur ordinateur, on attaque au clic)
    if (i.dodge) k.dodge = true;
    if (i.ult) k.ult = true;
    if (k.mx || k.my || k.fire || i.dodge || i.ult) k.at = this.time; // une vraie commande repousse le retour de l'IA
  }

  playerState(userId) {
    const h = this.heroes.get(userId);
    const r = this.run;
    const out = { run: this.publicRunInfo(), hero: null, vote: null };
    const u = this.db.userById(userId);
    if (u) out.profile = { level: u.level, xp: u.xp, xpNext: PROGRESSION.xpForLevel(u.level), attrPoints: u.attrPoints || 0, glacons: u.glacons || 0 };
    if (r.vote) {
      out.vote = {
        options: r.vote.options.map((o) => ({ id: o, cost: this.upgradeCost(o), afford: this.canAfford(o), level: r.upgrades[o] || 0 })),
        counts: this.voteCounts(), mine: r.vote.votes.get(userId) || null, endsAt: r.vote.endsAt
      };
    }
    if (h) {
      out.hero = {
        alive: h.alive, hp: Math.ceil(h.hp), maxHp: h.maxHp, ult: Math.min(1, h.ult), ctl: !!h.ctl, dodgeIn: Math.max(0, +((h.dodgeCd || 0) - this.time).toFixed(1)), hasUlt: !!CLASSES[h.cls].ult && !!h.ultUnlocked, ultName: (h.ultUnlocked && CLASSES[h.cls].ultName) || null,
        zombie: h.zombie, kills: h.runKills, xp: h.runXp, gold: h.runGold,
        buffs: Object.fromEntries(Object.entries(h.buffs).filter(([, v]) => v > 0).map(([k, v]) => [k, Math.ceil(v)])),
        status: Object.keys(h.status), dmg: Math.round(h.dmg), armor: Math.round(h.armor * 100), glacons: h.runGlacons || 0,
        resting: !!h.resting,
        building: (() => { const b = this.buildingOfHero(h); return b ? { name: b.name, hp: Math.ceil(b.hp), max: b.max, shared: b.owners.length } : null; })()
      };
    }
    return out;
  }

  broadcastPlayers() {
    for (const s of this.io.sockets.sockets.values()) {
      const u = s.data.userId && this.db.userById(s.data.userId);
      if (!u) continue;
      s.emit('state', this.playerState(u.id));
    }
  }
}

Object.assign(Game.prototype, require('./heroes'), require('./mobs'), require('./telegraph'), require('./combos'));
module.exports = Game;
Game.randomTree = randomTree; // pour les tests
