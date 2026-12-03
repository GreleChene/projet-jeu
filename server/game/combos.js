'use strict';
/*
 * Combos entre classes : deux héros proches (GD.COMBO.R) dont les classes forment une paire (GD.COMBOS, GD.comboOf)
 * déclenchent un effet commun, s'il y a des monstres autour. Vérifié toutes les COMBO.CHECK s pendant les manches ;
 * temps de recharge par paire de héros (PAIR_CD) et par héros (HERO_CD : un héros ne fait qu'un combo à la fois).
 */
const GD = require('../../shared/constants');
const achLib = require('../achievements');
const U = require('./util');
const { COMBO, COMBOS, COMBO_IDS, CLASSES } = GD;

module.exports = {
  updateCombos(dt) {
    this.comboT = (this.comboT || 0) - dt;
    if (this.comboT > 0) return;
    this.comboT = COMBO.CHECK;
    const cd = (this.run.comboCd ||= new Map());
    const list = [];
    for (const h of this.heroes.values()) {
      if (!h.alive || h.zombie || h.dashing || h.chain || !CLASSES[h.cls] || !CLASSES[h.cls].tier) continue;
      if (this.time - (h.comboAt === undefined ? -99 : h.comboAt) < COMBO.HERO_CD) continue;
      list.push(h);
    }
    if (list.length < 2) return;
    U.shuffle(list);
    const used = new Set();
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (used.has(a)) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (used.has(b) || (a.x - b.x) ** 2 + (a.y - b.y) ** 2 > COMBO.R * COMBO.R) continue;
        const key = a.nid < b.nid ? a.nid + ':' + b.nid : b.nid + ':' + a.nid;
        if (this.time < (cd.get(key) || 0)) continue;
        const id = GD.comboOf(a.cls, b.cls);
        if (!id || !this.nearestMob((a.x + b.x) / 2, (a.y + b.y) / 2, COMBO.NEED)) continue;
        cd.set(key, this.time + COMBO.PAIR_CD);
        used.add(a); used.add(b);
        this.triggerCombo(id, a, b);
        break;
      }
    }
  },

  // Effet du combo id, déclenché par les héros a et b
  triggerCombo(id, a, b) {
    const c = COMBOS[id];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const near = this.nearestMob(mx, my, COMBO.NEED);
    const cx = near ? near.x : mx, cy = near ? near.y : my;
    const pow = (h) => h.dmg * this.dmgMul(h);
    const avg = (pow(a) + pow(b)) / 2;
    a.comboAt = b.comboAt = this.time;
    let fxR = 60;
    // explosion autour du monstre le plus proche du duo
    if (c.blast) {
      const B = c.blast;
      fxR = B.r;
      this.mobsInRadius(cx, cy, B.r).forEach((m, i) => {
        const o = i % 2 ? b : a;
        const oh = B.slow || B.freeze || B.burn || B.poison
          ? { slow: B.slow || 0, freeze: B.freeze || 0, burn: B.burn ? o.dmg * B.burn : 0, poison: B.poison ? o.dmg * B.poison : 0, dur: 3 } : null;
        if (B.knock && !m.boss) {
          let u = m.x - cx, v = m.y - cy, n = Math.hypot(u, v);
          if (n < 1) { u = 1; v = 0; n = 1; }
          m.x += (u / n) * B.knock; m.y += (v / n) * B.knock;
        }
        if (B.blind) m.status.blind = { t: Math.max(m.boss ? B.blind / 2 : B.blind, (m.status.blind && m.status.blind.t) || 0) }; // garde un aveuglement plus long (rapaces)
        if (B.mark) m.status.mark = { t: 4, v: Math.max(B.mark, (m.status.mark && m.status.mark.v) || 0) };
        this.damageMob(m, avg * B.dmg, o, { splash: true, onHit: oh });
      });
    }
    // coup terrible sur le monstre le plus résistant
    if (c.strike) {
      let t = null;
      for (const m of this.mobsInRadius(mx, my, COMBO.NEED)) if (!t || m.hp > t.hp) t = m;
      if (t) {
        const total = (pow(a) + pow(b)) * c.strike.mult;
        this.fx(['dash', Math.round(a.x), Math.round(a.y), Math.round(t.x), Math.round(t.y)]);
        this.fx(['dash', Math.round(b.x), Math.round(b.y), Math.round(t.x), Math.round(t.y)]);
        if (c.strike.mark) t.status.mark = { t: 5, v: Math.max(c.strike.mark, (t.status.mark && t.status.mark.v) || 0) };
        this.damageMob(t, total / 2, a, { crit: true, splash: true });
        this.damageMob(t, total / 2, b, { crit: true, splash: true });
      }
    }
    // monstres endormis (les boss sont seulement ralentis)
    if (c.stun) {
      fxR = c.stun.r;
      for (const m of this.mobsInRadius(cx, cy, c.stun.r)) this.applyStatus(m, m.boss ? { slow: 0.5, dur: c.stun.freeze } : { freeze: c.stun.freeze });
    }
    // marque : les monstres autour reçoivent plus de dégâts
    if (c.mark) {
      fxR = c.mark.r;
      for (const m of this.mobsInRadius(cx, cy, c.mark.r)) m.status.mark = { t: c.mark.dur, v: Math.max(c.mark.v, (m.status.mark && m.status.mark.v) || 0) };
    }
    // volée de projectiles tirés par les deux héros
    if (c.volley) {
      const V = c.volley;
      const targets = this.mobsInRadius(mx, my, 420).sort((p, q) => (p.x - mx) ** 2 + (p.y - my) ** 2 - ((q.x - mx) ** 2 + (q.y - my) ** 2));
      for (let i = 0; i < V.n && targets.length; i++) {
        const s = i % 2 ? b : a, t = targets[i % targets.length];
        this.shoot({ kind: V.proj, side: 'hero', x: s.x, y: s.y - 10, target: t, tx: t.x, ty: t.y, dmg: pow(s) * V.mult, owner: s, speed: 600 + (i % 3) * 40, onHit: V.burn ? { burn: s.dmg * V.burn, dur: 3 } : null });
      }
    }
    // zone posée au sol (acide : l'alchimiste en est le maître, pour son venin)
    if (c.zone) {
      const Z = c.zone, owner = CLASSES[b.cls].venom ? b : a;
      fxR = Math.max(fxR, Z.r);
      this.zones.push({ kind: Z.kind, x: cx, y: cy, r: Z.r, t: Z.t, owner });
    }
    // soins et renforts
    const inR = (o) => o.alive && (o.x - mx) ** 2 + (o.y - my) ** 2 <= COMBO.RB * COMBO.RB;
    if (c.heal) for (const o of this.heroes.values()) if (inR(o) && o.hp < o.maxHp) this.healHero(o, o.maxHp * c.heal, a);
    if (c.allyHeal) for (const al of this.allies) if ((al.ownerId === a.id || al.ownerId === b.id) && al.hp > 0) al.hp = Math.min(al.maxHp, al.hp + al.maxHp * c.allyHeal);
    if (c.buff) for (const o of this.heroes.values()) if (inR(o)) for (const [k, dur] of Object.entries(c.buff)) o.buffs[k] = Math.max(o.buffs[k] || 0, dur);
    if (c.ult) for (const o of [a, b]) if (o.ultUnlocked && CLASSES[o.cls].ult) o.ult = Math.min(1, (o.ult || 0) + c.ult);
    if (c.stealth) for (const o of [a, b]) o.buffs.stealth = Math.max(o.buffs.stealth || 0, c.stealth);
    // stream : lien entre les deux héros, anneau et nom du combo
    this.fx(['combo', COMBO_IDS.indexOf(id), Math.round(a.x), Math.round(a.y), Math.round(b.x), Math.round(b.y), Math.round(cx), Math.round(cy), Math.round(fxR)]);
    // statistiques (moments forts) et succès des joueurs
    for (const h of [a, b]) {
      h.runCombos = (h.runCombos || 0) + 1;
      const u = !h.isBot && h.userId && this.db.userById(h.userId);
      if (u) { achLib.add(u, 'combos'); (u.comboSeen ||= {})[id] = 1; }
    }
    if ((!a.isBot || !b.isBot) && this.time - (this.comboFeedAt === undefined ? -99 : this.comboFeedAt) >= COMBO.FEED_EVERY) {
      this.comboFeedAt = this.time;
      this.pushFeed(`🤝 ${a.name} + ${b.name} : ${c.icon} ${c.name} !`);
    }
  }
};
