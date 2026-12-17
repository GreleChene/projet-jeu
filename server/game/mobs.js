'use strict';
/*
 * Monstres : composition des vagues, IA, capacités des boss, dégâts et récompenses.
 */
const GD = require('../../shared/constants');
const Terrain = require('../../shared/terrain');
const U = require('./util');
const { WORLD, MOBS, MOB_IDS, BOSS_WAVES, CLASSES, BOSS_PHASE: BP } = GD;
const TELE = BP.TELE, SQ = BP.SQUASH;

module.exports = {
  /* --------------------------- Composition des vagues --------------------------- */
  mobPool(w) {
    const pool = [];
    const add = (era, weightMul) => {
      for (const id of MOB_IDS) {
        const d = MOBS[id];
        if (d.boss || d.ally || d.era !== era || d.from > w || !d.w) continue;
        for (let i = 0; i < Math.round(d.w * weightMul); i++) pool.push(id);
      }
    };
    if (w <= 30) add(1, 1);
    else if (w <= 60) { add(2, 1); add(1, 0.3); }
    else if (w <= 90) { add(3, 1); add(2, 0.3); }
    else { add(1, 1); add(2, 1); add(3, 1); }
    // les ères suivantes n'ont pas encore tous leurs monstres au début : on complète
    if (!pool.length) add(1, 1);
    return pool;
  },

  // w = manche de puissance (voir powerWave)
  scaling(w) {
    const B = GD.BALANCE;
    const D = GD.DIFFICULTIES[this.run.difficulty] || GD.DIFFICULTIES.normal;
    const n = Math.max(1, this.scaleHeroes()); // (sans les recrues)
    const diff = this.settings.difficulty;
    const pact = this.run.pactActive ? 1.5 : 1;
    const curve = 1 + B.WAVE_HP_LINEAR * (w - 1) + B.WAVE_HP_QUAD * (w - 1) ** 2;
    const extra = Math.pow(n - 1, B.HERO_SCALE_EXP); // héros en plus, avec une progression légèrement plus que proportionnelle
    const mods = D.mobHp * diff * pact * (1 + B.HP_PER_HERO * extra);
    return {
      hp: curve * mods,
      // les boss suivent une courbe plus douce (exposant < 1), sinon ils deviennent démesurés en fin de partie
      bossCurveHp: Math.pow(curve, B.BOSS_WAVE_EXP) * mods,
      dmg: (1 + B.WAVE_DMG * (w - 1)) * B.MOB_DMG * D.mobDmg * Math.sqrt(diff) * (1 + B.DMG_PER_HERO * extra),
      bossHp: B.BOSS_HP_BASE + B.BOSS_HP_PER_HERO * (1 + Math.min(extra, 120)),
      count: Math.min(B.MOB_COUNT_HERO_CAP, 1 + B.MOB_COUNT_PER_HERO * extra) * pact * D.mobCount * Math.sqrt(diff)
    };
  },

  buildWave(realWave) {
    const r = this.run;
    const w = this.eqWave(realWave); // contenu : manche équivalente du classique (types de monstres, boss)
    const pw = this.powerWave(realWave); // puissance : selon les manches réellement jouées
    const sc = this.scaling(pw);
    const pool = this.mobPool(w);
    // au-delà de MAX_WAVE_MOBS, on renforce les monstres au lieu d'en ajouter
    const B = GD.BALANCE, MAX_WAVE_MOBS = B.MAX_WAVE_MOBS;
    let total = Math.round((B.MOB_COUNT_BASE + B.MOB_COUNT_PER_WAVE * pw) * sc.count * this.twistVal('mobCount', 1));
    if (total > MAX_WAVE_MOBS) { r.hpBoost = total / MAX_WAVE_MOBS; total = MAX_WAVE_MOBS; } else r.hpBoost = 1;
    const eliteChance = Math.min(B.ELITE_MAX * this.twistVal('elite', 1), (B.ELITE_BASE + pw * B.ELITE_PER_WAVE) * this.twistVal('elite', 1));
    r.queue = [];
    for (let i = 0; i < total; i++) r.queue.push({ type: U.pick(pool), elite: Math.random() < eliteChance });
    // les manches durent plus longtemps quand il y a plus de joueurs (et plus de monstres)
    const heroes = Math.max(1, this.scaleHeroes());
    const duration = Math.min(B.WAVE_DURATION_MAX, B.WAVE_DURATION_BASE + pw * B.WAVE_DURATION_PER_WAVE + Math.pow(Math.max(0, heroes - 1), B.HERO_SCALE_EXP) * B.WAVE_DURATION_PER_HERO);
    r.packInterval = 2.2;
    r.packSize = Math.max(1, Math.ceil(total / (duration / r.packInterval)));
    r.spawnT = 1.5;
    r.waveTotal = total;
    r.bossPending = (BOSS_WAVES[w] || []).slice();
    // modificateur « Boss en double » : chaque boss arrive avec son jumeau
    if (this.twistVal('bossDouble', false)) r.bossPending = r.bossPending.flatMap((id) => [id, id]);
    r.bossCount = r.bossPending.length;

    // Manche 30 : tous les sapins se déracinent !
    if (w === 30 && !r.uprooted) {
      const trees = Terrain.frostTrees(this.terrain, r.seed);
      r.uprooted = true;
      this.terrainChanged();
      const quick = this.run.mode === 'quick';
      const max = Math.min(trees.length, quick ? 4 + this.scaleHeroes() * 2 : 12 + this.scaleHeroes() * 3, 70);
      U.shuffle(trees);
      for (let i = 0; i < trees.length; i++) {
        if (i < max) this.spawnMob('treant', trees[i].x, trees[i].y, {});
        this.fx(['uproot', Math.round(trees[i].x), Math.round(trees[i].y)]);
      }
    }
  },

  updateSpawns(dt) {
    const r = this.run;
    r.spawnT -= dt;
    if (r.queue.length && r.spawnT <= 0 && this.mobs.length < this.settings.maxAliveMobs) {
      r.spawnT = r.packInterval;
      const a = Math.random() * Math.PI * 2;
      const sc = this.scaling(this.powerWave(r.wave));
      for (let i = 0; i < r.packSize && r.queue.length; i++) {
        const q = r.queue.pop();
        const p = this.edgePoint(a + U.rand(-0.15, 0.15));
        this.spawnMob(q.type, p.x + U.rand(-30, 30), p.y + U.rand(-30, 30), { elite: q.elite, sc });
      }
    }
    // Le boss arrive en fin de manche
    if (!r.queue.length && r.bossPending.length && this.mobs.length <= Math.max(3, r.waveTotal * 0.1)) {
      const list = r.bossPending;
      r.bossPending = [];
      const base = Math.random() * Math.PI * 2;
      list.forEach((id, i) => {
        const p = this.edgePoint(base + (i * Math.PI * 2) / list.length);
        this.spawnMob(id, p.x, p.y, {});
        this.fx(['bossin', MOB_IDS.indexOf(id)]);
        this.pushFeed(`⚠️ ${MOBS[id].name} entre dans la bataille !`);
      });
      this.announce(list.map((id) => MOBS[id].name).join(' · '), list.length > 1 ? 'Ils arrivent tous ensemble !' : 'BOSS');
    }
  },

  spawnMob(type, x, y, opts = {}) {
    const d = MOBS[type];
    const sc = opts.sc || this.scaling(this.powerWave(Math.max(1, this.run.wave)));
    const elite = !!opts.elite && !d.boss;
    const bf = d.ally ? { hp: 1, dmg: 1 } : this.bossFactor(type); // partie rapide : adaptation à la puissance de la manche
    const tw = d.ally ? 1 : 0; // les invocations des héros ne subissent pas les modificateurs de partie
    // (boss en double : chaque jumeau a une part réduite des PV, GD.TWISTS.deuxboss.bossDouble)
    const hpMul = (d.boss ? sc.bossCurveHp * sc.bossHp * (this.twistVal('bossDouble', 0) || 1) : sc.hp * (this.run.hpBoost || 1) * (tw ? 1 : this.twistVal('mobHp', 1))) * bf.hp * (elite ? GD.BALANCE.ELITE_HP : 1);
    const m = {
      nid: this.nid++, type, x, y, boss: !!d.boss, elite,
      maxHp: Math.round(d.hp * hpMul), hp: 0,
      dmg: d.dmg * sc.dmg * bf.dmg * (d.boss ? GD.BALANCE.BOSS_DMG : 1) * (elite ? GD.BALANCE.ELITE_DMG : 1) * (tw ? 1 : this.twistVal('mobDmg', 1)),
      speed: d.speed * U.rand(0.92, 1.08) * (tw || d.boss ? 1 : this.twistVal('mobSpeed', 1)), range: d.range, cd: d.cd,
      size: d.size * (elite ? 1.3 : 1), atkT: U.rand(0, d.cd), facing: Math.atan2(WORLD.CY - y, WORLD.CX - x),
      status: {}, target: null, targetId: 'tower', retargetT: 0, attackAnim: 0, auraT: 0, charging: null, casting: null, phase2: false,
      abil: (d.abilities || []).map((a) => ({ ...a, t: a.cd * 0.5 }))
    };
    m.hp = m.maxHp;
    this.mobs.push(m);
    return m;
  },

  /* --------------------------- IA des monstres --------------------------- */
  updateMobs(dt) {
    const tmp = [];
    for (const m of this.mobs) {
      if (m.hp <= 0) continue;
      const d = MOBS[m.type];
      m.attackAnim -= dt;
      // dégâts sur la durée : au dernier frappeur, sauf le venin, qui reste à l'alchimiste qui l'a posé (s'il est toujours en jeu)
      const speedMul = this.tickStatus(m, dt, (n, kind, by) => this.damageMob(m, n, by && this.heroes.get(by.id) === by ? by : m.lastHitBy, { dot: true }));
      if (m.hp <= 0) continue;

      if (d.aura) {
        m.auraT -= dt;
        if (m.auraT <= 0) {
          m.auraT = 0.5;
          const r2 = (d.aura.radius + m.size) ** 2;
          for (const h of this.heroes.values()) if (h.alive && (h.x - m.x) ** 2 + (h.y - m.y) ** 2 < r2) this.applyStatus(h, { burn: d.aura.burn * (1 + 0.04 * this.run.wave), dur: 1.5 });
        }
      }
      if (m.charging) { this.updateMobCharge(m, dt); continue; }
      if (m.casting) {
        m.casting.t -= dt;
        if (m.casting.t <= 0) { const then = m.casting.then; m.casting = null; if (then) then(); }
        continue;
      }
      if (speedMul === 0) continue; // gelé
      // charmé (enchanteresse) : n'attaque plus et erre
      if (m.status.charm) {
        m.wanderA = (m.wanderA === undefined ? Math.random() * Math.PI * 2 : m.wanderA) + U.rand(-2, 2) * dt;
        this.moveToward(m, m.x + Math.cos(m.wanderA) * 20, m.y + Math.sin(m.wanderA) * 20, m.speed * 0.3 * speedMul, dt);
        continue;
      }

      for (const ab of m.abil) {
        ab.t -= dt;
        if (ab.t <= 0) { ab.t = ab.cd * U.rand(0.9, 1.1); this.mobAbility(m, ab); }
      }
      if (m.charging || m.casting) continue;

      // choix de la cible
      m.retargetT -= dt;
      if (m.retargetT <= 0 || (m.target && (!this.unitAlive(m.target) || this.unitHidden(m.target)))) {
        m.retargetT = 0.5;
        m.target = this.mobChooseTarget(m, d);
        m.targetId = m.target ? 'unit' : 'tower';
      }
      let tx, ty, reach;
      if (m.target) { tx = m.target.x; ty = m.target.y; reach = m.range + (m.target.size || 12); }
      else { tx = WORLD.CX; ty = WORLD.CY; reach = m.range + WORLD.TOWER_R; }
      // un rempart barre la route : le monstre (corps à corps) doit le casser ; les tireurs visent par-dessus
      const wall = !d.ranged && this.wallBlocking(m, tx, ty);
      if (wall) {
        const dw = Math.hypot(wall.x - m.x, wall.y - m.y);
        if (dw > m.range + 26) this.moveToward(m, wall.x, wall.y, m.speed * speedMul, dt);
        else m.facing = Math.atan2(wall.y - m.y, wall.x - m.x);
        m.atkT -= dt;
        if (dw <= m.range + 30 && m.atkT <= 0) {
          m.atkT = m.cd; m.attackAnim = 0.25;
          wall.hp -= m.dmg;
          // Pieux (tour de défense) : l'attaquant se blesse
          if (this.run.upgrades.df_spikes) this.damageMob(m, 6 * this.run.upgrades.df_spikes * (1 + 0.08 * (this.run.wave - 1)), null, { dot: true });
          if (wall.hp <= 0) { wall.hp = 0; this.fx(['bdestroy', Math.round(wall.x), Math.round(wall.y)]); }
        }
        continue;
      }
      const dist = Math.hypot(tx - m.x, ty - m.y);
      // dans la brume (hors de la carte), les monstres avancent plus vite jusqu'à entrer dans la zone de jeu
      const fog = m.x < 0 || m.y < 0 || m.x > WORLD.W || m.y > WORLD.H ? 2.2 : 1;
      if (dist > reach) this.moveToward(m, tx, ty, m.speed * speedMul * fog, dt);
      else m.facing = Math.atan2(ty - m.y, tx - m.x);
      m.atkT -= dt;
      if (dist <= reach + 4 && m.atkT <= 0) {
        m.atkT = m.cd;
        m.attackAnim = 0.25;
        // aveuglé (fauconnier) : une attaque sur deux est ratée
        if (m.status.blind && Math.random() < 0.5) this.fx(['text', Math.round(m.x), Math.round(m.y - m.size - 12), 'raté', '#cfd6e0']);
        else this.mobAttack(m, d);
      }
      // séparation douce
      if (!m.boss) {
        this.mobHash.query(m.x, m.y, m.size * 2, tmp);
        for (const o of tmp) {
          if (o === m) continue;
          const dx = m.x - o.x, dy = m.y - o.y;
          const min = (m.size + o.size) * 0.8;
          const dd = dx * dx + dy * dy;
          if (dd > 0.01 && dd < min * min) {
            const k = ((min - Math.sqrt(dd)) / Math.sqrt(dd)) * 0.3;
            m.x += dx * k; m.y += dy * k;
          }
        }
        tmp.length = 0;
      }
      // ne pas entrer dans la tour
      const tdx = m.x - WORLD.CX, tdy = m.y - WORLD.CY;
      const td = Math.hypot(tdx, tdy), tmin = WORLD.TOWER_R + m.size * 0.6;
      if (td < tmin && td > 0) { m.x = WORLD.CX + (tdx / td) * tmin; m.y = WORLD.CY + (tdy / td) * tmin; }
    }
  },

  unitAlive(u) { return u.alive !== undefined ? u.alive : u.hp > 0; },
  unitHidden(u) { return u.nid && this.heroes.get(u.id) === u && this.isInvisible(u); },

  mobChooseTarget(m, d) {
    const aggro = (m.boss ? 280 : d.ranged ? d.range + 60 : 150) * this.twistVal('aggro', 1);
    let best = null, bd = aggro * aggro;
    for (const h of this.heroes.values()) {
      if (!h.alive) continue;
      const dd = (h.x - m.x) ** 2 + (h.y - m.y) ** 2;
      if (dd < bd && !this.isInvisible(h)) { bd = dd; best = h; }
    }
    for (const a of this.allies) {
      if (a.hp <= 0) continue;
      const dd = (a.x - m.x) ** 2 + (a.y - m.y) ** 2;
      if (dd < bd) { bd = dd; best = a; }
    }
    return best || this.buildingOnPath(m);
  },

  // Bâtiment situé sur le chemin direct du monstre vers la tour (pas de détour)
  buildingOnPath(m) {
    const dx = WORLD.CX - m.x, dy = WORLD.CY - m.y;
    const L = Math.hypot(dx, dy);
    if (L < 1) return null;
    const ux = dx / L, uy = dy / L;
    let best = null, bt = Infinity;
    for (const b of this.run.buildings) {
      if (b.hp <= 0) continue;
      const px = b.x - m.x, py = b.y - m.y;
      const t = px * ux + py * uy;
      if (t < -b.size || t > L) continue;
      if (Math.abs(px * uy - py * ux) < b.size + m.size + 18 && t < bt) { bt = t; best = b; }
    }
    return best;
  },

  hitUnit(u, dmg, onHit, src) {
    if (u.isBuilding) this.damageBuilding(u, dmg);
    else if (this.heroes.get(u.id) === u) this.damageHero(u, dmg, onHit, false, src);
    else this.damageAlly(u, dmg);
  },

  scaledOnHit(oh) {
    if (!oh) return null;
    const k = 1 + 0.05 * this.run.wave;
    return { slow: oh.slow, dur: oh.dur, poison: oh.poison ? oh.poison * k : 0, burn: oh.burn ? oh.burn * k : 0 };
  },

  mobAttack(m, d) {
    const t = m.target;
    if (d.explode) {
      // champignon explosif : explose au contact
      const ex = d.explode;
      this.fx(['boom', Math.round(m.x), Math.round(m.y), ex.radius, 2]);
      this.zones.push({ kind: 'poison', x: m.x, y: m.y, r: ex.radius, t: 4, dps: ex.poison * (1 + 0.05 * this.run.wave) });
      for (const h of this.heroes.values()) if (h.alive && (h.x - m.x) ** 2 + (h.y - m.y) ** 2 < ex.radius ** 2) { h.lastHitBy = m.type; this.damageHero(h, m.dmg, this.scaledOnHit({ poison: ex.poison, dur: ex.dur })); }
      for (const a of this.allies) if ((a.x - m.x) ** 2 + (a.y - m.y) ** 2 < ex.radius ** 2) this.damageAlly(a, m.dmg);
      if (!t) this.damageTower(m.dmg);
      m.hp = 0;
      return;
    }
    if (d.ranged) {
      const tx = t ? t.x : WORLD.CX, ty = t ? t.y : WORLD.CY;
      this.shoot({ kind: d.ranged, side: 'mob', from: m.type, x: m.x, y: m.y - 6, tx, ty, dmg: m.dmg, speed: 360, homing: false, onHit: this.scaledOnHit(d.onHit), life: 2.5 });
      return;
    }
    if (t) this.hitUnit(t, m.dmg, this.scaledOnHit(d.onHit), m);
    else this.damageTower(m.dmg);
  },

  // élément d'une attaque (index dans BOSS_PHASE.ELEMENTS : 0 pierre, 1 feu, 2 poison, 3 givre)
  elOf(ab) {
    const el = (ab && ab.el) || (ab && ab.burn ? 'fire' : ab && ab.poison ? 'poison' : ab && ab.slow ? 'frost' : 'stone');
    return Math.max(0, BP.ELEMENTS.indexOf(el));
  },
  // un héros vivant à moins de r du boss ?
  bossHasPrey(m, r) {
    for (const h of this.heroes.values()) if (h.alive && (h.x - m.x) ** 2 + (h.y - m.y) ** 2 < r * r) return true;
    return false;
  },
  // cible d'une attaque dirigée : la cible du boss si c'est un héros à portée, sinon le héros le plus proche (ou au hasard)
  bossPrey(m, r, random) {
    const t = m.target;
    if (!random && t && t.cls && t.alive && this.heroes.get(t.id) === t && (t.x - m.x) ** 2 + (t.y - m.y) ** 2 < r * r) return t;
    const list = [];
    for (const h of this.heroes.values()) if (h.alive && !this.isInvisible(h) && (h.x - m.x) ** 2 + (h.y - m.y) ** 2 < r * r) list.push(h);
    if (!list.length) return null;
    if (random) return U.pick(list);
    list.sort((a, b) => U.dist(a, m) - U.dist(b, m));
    return list[0];
  },
  // impact d'une attaque annoncée : dégâts (× ab.dmg), statuts, recul éventuel
  teleStrike(m, z, ab, push) {
    if (m.hp <= 0) return;
    const dmg = m.dmg * (ab.dmg || 1);
    const oh = this.scaledOnHit({ slow: ab.slow, dur: 2.5, poison: ab.poison, burn: ab.burn });
    this.teleHit(z, (h) => {
      h.lastHitBy = m.type;
      this.damageHero(h, dmg, oh);
      if (push && h.alive) {
        let u = h.x - z.x, v = h.y - z.y, n = Math.hypot(u, v);
        if (n < 1) { u = 1; v = 0; n = 1; }
        h.x += (u / n) * push; h.y += (v / n) * push; this.clampHero(h);
      }
    }, (a) => this.damageAlly(a, dmg));
  },
  // flaque de poison laissée par une attaque (flaque, ou slam de poison)
  poisonPuddle(x, y, r, ab) {
    this.zones.push({ kind: 'poison', x, y, r, t: ab.puddle ? 3 : 4, dps: ab.poison * (1 + 0.05 * this.run.wave) });
  },

  mobAbility(m, ab) {
    const d = MOBS[m.type];
    switch (ab.type) {
      case 'slam': {
        const r = ab.radius;
        let any = (m.x - WORLD.CX) ** 2 + (m.y - WORLD.CY) ** 2 < (r + WORLD.TOWER_R) ** 2;
        if (!any) any = this.bossHasPrey(m, r + 40);
        if (!any) { ab.t = 1; return; }
        const x = m.x, y = m.y, el = this.elOf(ab);
        const z = this.telegraph({ kind: 'telegraph', x, y, r, t: TELE.slam, el, src: m });
        z.onEnd = () => {
          if (m.hp <= 0) return;
          this.fx(['slam', Math.round(x), Math.round(y), r, el]);
          this.teleStrike(m, z, ab);
          if ((x - WORLD.CX) ** 2 + (y - WORLD.CY) ** 2 < (r + WORLD.TOWER_R) ** 2) this.damageTower(m.dmg * ab.dmg);
          if (ab.poison) this.poisonPuddle(x, y, r * 0.7, ab);
        };
        break;
      }
      // pluie : un impact sur chaque héros proche (là où il se tient à l'annonce), le reste au hasard autour
      case 'rain': {
        const R = BP.RAIN_RANGE;
        const prey = [];
        for (const h of this.heroes.values()) if (h.alive && (h.x - m.x) ** 2 + (h.y - m.y) ** 2 < R * R) prey.push(h);
        if (!prey.length) { ab.t = 1.5; return; }
        U.shuffle(prey);
        const pts = prey.slice(0, ab.n).map((h) => ({ x: h.x, y: h.y }));
        for (let i = pts.length; i < ab.n; i++) {
          const o = pts[i % pts.length], a = Math.random() * Math.PI * 2, dd = U.rand(ab.r * 1.2, ab.r * 3.2);
          pts.push({ x: o.x + Math.cos(a) * dd, y: o.y + Math.sin(a) * dd * SQ });
        }
        const el = this.elOf(ab), r = ab.r;
        for (const p of pts) {
          const x = U.clamp(p.x, 20, WORLD.W - 20), y = U.clamp(p.y, 30, WORLD.H - 20);
          const z = this.telegraph({ kind: 'trock', x, y, r, t: TELE.rain + Math.random() * 0.35, el, src: m });
          z.onEnd = () => {
            if (m.hp <= 0) return;
            this.fx(['slam', Math.round(x), Math.round(y), r, el]);
            this.teleStrike(m, z, ab);
            if (ab.puddle && ab.poison) this.poisonPuddle(x, y, r * 0.8, ab);
          };
        }
        this.fx(['cast', Math.round(m.x), Math.round(m.y), el, Math.round(m.size)]);
        break;
      }
      // onde en anneau : sûr tout près du boss… ou loin
      case 'ring': {
        if (!this.bossHasPrey(m, ab.ro + 30)) { ab.t = 1.5; return; }
        const x = m.x, y = m.y, el = this.elOf(ab);
        const z = this.telegraph({ kind: 'tring', x, y, r: ab.ro, ri: ab.ri, t: TELE.ring, el, src: m });
        m.casting = { t: TELE.ring };
        z.onEnd = () => {
          if (m.hp <= 0) return;
          this.fx(['wave', Math.round(x), Math.round(y), ab.ri, ab.ro, el]);
          this.teleStrike(m, z, ab);
        };
        break;
      }
      // souffle en cône devant le boss (plusieurs têtes : plusieurs cônes)
      case 'cone': {
        const t = this.bossPrey(m, ab.len + 40);
        if (!t) { ab.t = 1.5; return; }
        const a0 = Math.atan2((t.y - m.y) / SQ, t.x - m.x), heads = ab.heads || 1, el = this.elOf(ab);
        m.facing = Math.atan2(t.y - m.y, t.x - m.x);
        m.casting = { t: TELE.cone };
        for (let i = 0; i < heads; i++) {
          const a = a0 + (i - (heads - 1) / 2) * (ab.half * 2 + 0.35);
          const z = this.telegraph({ kind: 'tcone', x: m.x, y: m.y, r: ab.len, a, half: ab.half, t: TELE.cone, el, src: m });
          z.onEnd = () => {
            if (m.hp <= 0) return;
            this.fx(['breath', Math.round(z.x), Math.round(z.y), ab.len, Math.round(a * 100), Math.round(ab.half * 100), el]);
            this.teleStrike(m, z, ab);
          };
        }
        break;
      }
      // fissures en croix (alternativement en + et en ×)
      case 'cross': {
        if (!this.bossHasPrey(m, ab.len)) { ab.t = 1.5; return; }
        ab.turn = !ab.turn;
        const a = (ab.turn ? 0 : Math.PI / 4) + U.rand(-0.2, 0.2), el = this.elOf(ab);
        const z = this.telegraph({ kind: 'tcross', x: m.x, y: m.y, r: ab.len, w: ab.w, a, t: TELE.cross, el, src: m });
        m.casting = { t: TELE.cross };
        z.onEnd = () => {
          if (m.hp <= 0) return;
          this.fx(['fissure', Math.round(z.x), Math.round(z.y), ab.len, Math.round(a * 100), ab.w, el]);
          this.teleStrike(m, z, ab);
        };
        break;
      }
      // bond sur un héros : cercle annoncé à l'arrivée, le boss se ramasse puis saute
      case 'leap': {
        const t = this.bossPrey(m, 600, true);
        if (!t) { ab.t = 1.5; return; }
        let ex = U.clamp(t.x, 40, WORLD.W - 40), ey = U.clamp(t.y, 60, WORLD.H - 30);
        const tdx = ex - WORLD.CX, tdy = ey - WORLD.CY, td = Math.hypot(tdx, tdy), tmin = WORLD.TOWER_R + m.size * 0.6;
        if (td < tmin) { ex = WORLD.CX + (tdx / (td || 1)) * tmin; ey = WORLD.CY + (tdy / (td || 1)) * tmin; } // pas dans la tour
        const el = this.elOf(ab);
        const z = this.telegraph({ kind: 'telegraph', x: ex, y: ey, r: ab.r, t: TELE.leap + TELE.flight, el, src: m });
        m.facing = Math.atan2(ey - m.y, ex - m.x);
        m.casting = { t: TELE.leap, then: () => { if (m.hp > 0) m.charging = { phase: 'leap', t: 0, dur: TELE.flight, sx: m.x, sy: m.y, ex, ey, hit: new Set(), mult: 0 }; } };
        z.onEnd = () => {
          if (m.hp <= 0) return;
          m.x = ex; m.y = ey; m.charging = null;
          this.fx(['slam', Math.round(ex), Math.round(ey), ab.r, el]);
          this.teleStrike(m, z, ab);
          if ((ex - WORLD.CX) ** 2 + (ey - WORLD.CY) ** 2 < (ab.r + WORLD.TOWER_R) ** 2) this.damageTower(m.dmg * ab.dmg);
          if (ab.puddle && ab.poison) this.poisonPuddle(ex, ey, ab.r * 0.8, ab);
        };
        break;
      }
      case 'summon': {
        if (this.mobs.length > this.settings.maxAliveMobs) return;
        // invocations proportionnées à la taille de l'équipe (petit groupe = moins de renforts)
        const hn = this.scaleHeroes();
        const n = Math.max(1, Math.round(ab.count * Math.min(1, Math.max(0.4, hn / 8)))) + Math.floor(hn / 10);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          this.spawnMob(ab.mob, m.x + Math.cos(a) * (m.size + 20), m.y + Math.sin(a) * (m.size + 20), {});
        }
        this.fx(['summon', Math.round(m.x), Math.round(m.y), Math.round(m.size * 2)]);
        break;
      }
      case 'volley': {
        const off = Math.random() * Math.PI;
        for (let i = 0; i < ab.count; i++) {
          const a = off + (i / ab.count) * Math.PI * 2;
          this.shoot({ kind: ab.proj, side: 'mob', from: m.type, x: m.x, y: m.y, angle: a, tx: 0, ty: 0, dmg: m.dmg * ab.dmg, speed: 280, homing: false, onHit: this.scaledOnHit(d.onHit || { slow: ab.proj === 'frost' ? 0.3 : 0, dur: 1.5 }), life: 3.5 });
        }
        break;
      }
      case 'charge': this.startCharge(m, ab.dmg, ab.chain || 1); break;
    }
  },

  // charge en ligne droite vers la cible (annoncée : bande au sol) ; chain > 1 : une autre charge suit aussitôt
  startCharge(m, mult, chain) {
    const t = m.target && this.unitAlive(m.target) ? m.target : this.bossPrey(m, 600);
    const tx = t ? t.x : WORLD.CX, ty = t ? t.y : WORLD.CY;
    const a = Math.atan2(ty - m.y, tx - m.x);
    const len = Math.min(380, Math.hypot(tx - m.x, ty - m.y) + 60);
    const ex = m.x + Math.cos(a) * len, ey = m.y + Math.sin(a) * len;
    m.charging = { phase: 'wind', t: 0.8, sx: m.x, sy: m.y, ex, ey, hit: new Set(), mult, chain };
    m.facing = a;
    this.telegraph({ kind: 'tline', x: m.x, y: m.y, x2: ex, y2: ey, r: m.size, t: 1.25, el: 0, src: m });
  },

  updateMobCharge(m, dt) {
    const C = m.charging;
    if (C.phase === 'wind') {
      C.t -= dt;
      if (C.t <= 0) { C.phase = 'run'; C.t = 0; C.dur = 0.45; }
      return;
    }
    C.t += dt;
    const k = Math.min(1, C.t / C.dur);
    m.x = C.sx + (C.ex - C.sx) * k; m.y = C.sy + (C.ey - C.sy) * k;
    if (C.phase === 'leap') { if (k >= 1) m.charging = null; return; } // bond : l'atterrissage est géré par la zone annoncée
    const r = m.size + 16;
    for (const h of this.heroes.values()) {
      if (!h.alive || C.hit.has(h) || (h.x - m.x) ** 2 + (h.y - m.y) ** 2 > r * r) continue;
      C.hit.add(h);
      h.lastHitBy = m.type;
      this.damageHero(h, m.dmg * C.mult);
    }
    const td = Math.hypot(m.x - WORLD.CX, m.y - WORLD.CY);
    if (td < WORLD.TOWER_R + m.size) {
      this.damageTower(m.dmg * C.mult);
      this.fx(['slam', Math.round(m.x), Math.round(m.y), m.size * 2, 0]);
      m.charging = null;
    } else if (k >= 1) m.charging = null;
    // charges enchaînées (phase 2)
    if (!m.charging && C.chain > 1 && m.hp > 0) this.startCharge(m, C.mult, C.chain - 1);
  },

  /*
   * Phase 2 (sous 50 % des PV) : le boss pousse un cri (onde de choc annoncée qui repousse les héros),
   * devient plus rapide, attaque plus souvent et gagne de nouvelles attaques (MOBS[…].p2).
   */
  bossPhase2(m) {
    const d = MOBS[m.type], P = d.p2 || {};
    m.phase2 = true;
    m.speed *= P.speed || 1.1;
    for (const ab of m.abil) {
      ab.cd *= P.cd || 0.85;
      ab.t = Math.min(ab.t, ab.cd);
      const o = P.mod && P.mod[ab.type];
      if (o) Object.assign(ab, o);
    }
    for (const a of P.add || []) m.abil.push({ ...a, t: BP.ROAR.t + U.rand(1.5, 3) });
    const el = this.elOf((P.add || [])[0] || d.abilities[0]);
    const r = Math.max(170, m.size * 3.2), x = m.x, y = m.y;
    const z = this.telegraph({ kind: 'telegraph', x, y, r, t: BP.ROAR.t, el, src: m });
    m.casting = { t: BP.ROAR.t };
    z.onEnd = () => {
      if (m.hp <= 0) return;
      this.fx(['slam', Math.round(x), Math.round(y), r, el]);
      this.teleStrike(m, z, { dmg: BP.ROAR.dmg }, BP.ROAR.push);
    };
    this.fx(['phase', Math.round(m.x), Math.round(m.y), MOB_IDS.indexOf(m.type), Math.round(m.size)]);
    this.announce(`${d.name} enragé !`, P.name ? `Phase 2 : ${P.name}` : 'Phase 2');
    this.pushFeed(`🔥 ${d.name} passe en phase 2${P.name ? ` : ${P.name}` : ''} !`);
  },

  /* --------------------------- Dégâts & morts --------------------------- */
  damageMob(m, amount, owner, opts = {}) {
    if (m.hp <= 0) return false;
    // sorts de la tour de mage : moins efficaces contre les boss (nerf)
    if (opts.tower && m.boss) amount *= 1 - GD.BALANCE.MAGE_TOWER.boss;
    // marque du faucon et acide : dégâts reçus augmentés
    if (m.status.mark) amount *= 1 + m.status.mark.v;
    // Coup de grâce (tour d'attaque) : les héros achèvent plus vite les monstres affaiblis
    if (owner && owner.cls && this.run.upgrades.at_execute && m.hp < m.maxHp * 0.3) amount *= 1 + 0.2 * this.run.upgrades.at_execute;
    // Marque de la tour (tour d'attaque)
    if (opts.extra && opts.extra.markV) m.status.mark = { t: 4, v: Math.max(opts.extra.markV, (m.status.mark && m.status.mark.v) || 0) };
    if (m.status.acid) amount *= 1 + m.status.acid.v;
    // effet secondaire « dégâts aux boss »
    if (m.boss && owner && owner.mods && owner.mods.bossDmg) amount *= 1 + owner.mods.bossDmg;
    // MVP et moments forts : dégâts réellement infligés (sans le surplus du coup fatal)
    if (owner) this.credit(owner, 'dmg', Math.min(amount, m.hp), { boss: m.boss, hit: !opts.dot });
    m.hp -= amount;
    if (m.boss && !m.phase2 && m.hp > 0 && m.hp <= m.maxHp * BP.AT) this.bossPhase2(m);
    // vol de vie : barbare (rage) et effet secondaire des objets
    if (owner && owner.cls && !opts.dot && !opts.byAlly && owner.alive) {
      const rc = CLASSES[owner.cls] && CLASSES[owner.cls].rage;
      const leech = (rc ? rc.leech : 0) + ((owner.mods && owner.mods.leech) || 0);
      if (leech) owner.hp = Math.min(owner.maxHp, owner.hp + amount * leech * this.bossHealMul);
      // Bénédiction (tour de soin) : vol de vie pour tous les héros
      if (this.run.upgrades.so_leech) owner.hp = Math.min(owner.maxHp, owner.hp + amount * 0.01 * this.run.upgrades.so_leech * this.bossHealMul);
    }
    if (opts.extra && owner) {
      // Orbe instable : explosion autour de la cible
      if (opts.extra.burst) {
        const B = opts.extra.burst;
        this.fx(['boom', Math.round(m.x), Math.round(m.y), B.r, 0]);
        for (const o of this.mobsInRadius(m.x, m.y, B.r)) if (o !== m) this.damageMob(o, amount * B.mult, owner, { splash: true });
      }
      // Carreau lourd : recul (pas les boss)
      if (opts.extra.knock && !m.boss && m.hp > 0) {
        const a = Math.atan2(m.y - owner.y, m.x - owner.x);
        m.x += Math.cos(a) * opts.extra.knock; m.y += Math.sin(a) * opts.extra.knock;
      }
    }
    if (opts.extra && owner && m.hp > 0) {
      if (opts.extra.venom) this.addVenom(m, owner, 1);
      const ch = opts.extra.charm;
      if (ch && !m.boss && Math.random() < ch.chance) { m.status.charm = { t: ch.dur }; this.fx(['charm', Math.round(m.x), Math.round(m.y - m.size - 10)]); }
    }
    if (owner && !opts.dot) m.lastHitBy = owner;
    if (opts.onHit) {
      const oh = opts.onHit;
      this.applyStatus(m, m.boss && oh.freeze ? { ...oh, freeze: Math.min(oh.freeze, 0.8) } : oh);
    }
    if (owner && owner.ult !== undefined && owner.ultUnlocked && !opts.dot && !opts.byAlly && !opts.splash) owner.ult = Math.min(1, owner.ult + 0.004);
    if (!opts.dot && (opts.crit || m.boss || Math.random() < 0.25)) {
      this.numBudget = (this.numBudget || 0) + 1;
      if (this.numBudget < 30) this.fx(['num', Math.round(m.x), Math.round(m.y - m.size - 6), Math.round(amount), opts.crit ? 1 : 0]);
    }
    if (m.hp <= 0) { this.onMobDeath(m, owner, opts); return true; }
    return false;
  },

  onMobDeath(m, killer, opts) {
    const d = MOBS[m.type];
    this.fx(['death', Math.round(m.x), Math.round(m.y), MOB_IDS.indexOf(m.type), m.boss ? 1 : 0]);
    const mult = m.elite ? 4 : 1;
    const hero = killer && this.heroes.get(killer.id) === killer ? killer : null;
    if (hero) {
      hero.runKills++;
      const mods = hero.mods || {};
      // Lame-nuit : invisible après une élimination
      if (mods.killStealth) hero.buffs.stealth = Math.max(hero.buffs.stealth || 0, mods.killStealth);
      // Cœur de magma : explosion de flammes (pas en chaîne)
      if (mods.magmaKill && !(opts && opts.magma)) {
        this.fx(['boom', Math.round(m.x), Math.round(m.y), 90, 0]);
        for (const o of this.mobsInRadius(m.x, m.y, 90)) if (o !== m && o.hp > 0) this.damageMob(o, hero.dmg * mods.magmaKill, hero, { splash: true, magma: true, onHit: { burn: hero.dmg * 0.1, dur: 3 } });
      }
      this.reward(hero, d.xp * mult, d.gold * mult);
      const u = hero.userId && this.db.userById(hero.userId);
      if (u) { u.stats.kills++; if (m.boss) u.stats.bossKills++; }
    }
    if (m.boss) {
      this.zones = this.zones.filter((z) => z.src !== m); // ses attaques annoncées s'effacent
      this.pushFeed(hero ? `🏆 ${hero.name} achève ${d.name} !` : `🏆 ${d.name} est vaincu !`);
      // récompense collective
      for (const h of this.heroes.values()) if (h !== hero) this.reward(h, d.xp * 0.5, d.gold * 0.5);
    }
  }
};
