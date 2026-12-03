'use strict';
/*
 * Attaques annoncées au sol (boss) : formes, test « dans la zone », impacts, esquives (IA « esquiver le boss »).
 * Les formes sont posées au sol : leur hauteur est écrasée (BOSS_PHASE.SQUASH), exactement comme sur le stream,
 * pour qu'un héros visiblement hors de la zone ne soit jamais touché.
 *   telegraph / trock : cercle de rayon r          tring : anneau (ri → r)
 *   tcone : souffle (longueur r, direction a, demi-angle half)      tcross : 4 fissures (longueur r, demi-largeur w, angle a)
 *   tline : charge (bande de demi-largeur r de (x, y) à (x2, y2), coordonnées réelles)
 * Zone : { kind, x, y, r, t (restant), d (durée de l'annonce), el (élément), src (boss), inside (héros dedans à l'annonce), onEnd }
 */
const GD = require('../../shared/constants');
const achLib = require('../achievements');
const U = require('./util');
const { WORLD, BOSS_PHASE: BP } = GD;
const SQ = BP.SQUASH;
const TELE = new Set(['telegraph', 'tline', 'tring', 'tcone', 'tcross', 'trock']);
// écart entre deux angles, dans [-π, π]
const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

module.exports = {
  isTele(z) { return TELE.has(z.kind) && z.t > 0; },

  // Annonce une attaque : la zone est ajoutée (durée d = t) et on note les héros qui s'y trouvent (pour compter les esquives)
  telegraph(z) {
    z.d = z.t;
    z.inside = new Set();
    for (const h of this.heroes.values()) if (h.alive && this.inTele(z, h.x, h.y)) z.inside.add(h.id);
    this.zones.push(z);
    return z;
  },

  // Le point (x, y) est-il dans la zone annoncée ? (marge : quelques pixels de plus, pour l'IA)
  inTele(z, x, y, margin = 0) {
    if (z.kind === 'tline') {
      const dx = z.x2 - z.x, dy = z.y2 - z.y, L2 = dx * dx + dy * dy || 1;
      const k = U.clamp(((x - z.x) * dx + (y - z.y) * dy) / L2, 0, 1);
      return (x - z.x - dx * k) ** 2 + (y - z.y - dy * k) ** 2 < (z.r + margin) ** 2;
    }
    const u = x - z.x, v = (y - z.y) / SQ, d = Math.hypot(u, v);
    switch (z.kind) {
      case 'telegraph': case 'trock': return d < z.r + margin;
      case 'tring': return d >= z.ri - margin && d < z.r + margin;
      case 'tcone': return d < z.r + margin && (d < 20 || Math.abs(angDiff(Math.atan2(v, u), z.a)) < z.half + margin / Math.max(d, 1));
      case 'tcross':
        for (let k = 0; k < 4; k++) {
          const a = z.a + (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
          const t = u * c + v * s, p = -u * s + v * c;
          if (t > -z.w - margin && t < z.r + margin && Math.abs(p) < z.w + margin) return true;
        }
        return false;
    }
    return false;
  },

  // Impact : onHero(h) pour chaque héros touché, onAlly(a) pour les invocations ; les héros sortis à temps
  // (ou protégés par une roulade) comptent une esquive
  teleHit(z, onHero, onAlly) {
    for (const h of this.heroes.values()) {
      if (!h.alive) continue;
      const inside = this.inTele(z, h.x, h.y);
      if (inside && !(h.invUntil > this.time)) onHero(h);
      else if (z.inside && z.inside.has(h.id)) this.dodged(h);
    }
    if (onAlly) for (const a of this.allies) if (a.hp > 0 && this.inTele(z, a.x, a.y)) onAlly(a);
  },

  // esquive réussie : statistique de la partie (moments forts) et succès des joueurs
  dodged(h) {
    h.runDodges = (h.runDodges || 0) + 1;
    if (h.isBot) return;
    const u = h.userId && this.db.userById(h.userId);
    if (u) achLib.add(u, 'dodges');
  },

  /* --------------------------- IA : esquiver le boss --------------------------- */
  // le héros veut-il esquiver ? (réglage d'IA « esquiver le boss » : toujours, si blessé, jamais)
  dodgeOn(h) {
    const mode = (h.ai && h.ai.dodge) || 'always';
    return mode === 'always' || (mode === 'hurt' && h.hp < h.maxHp * 0.5);
  },
  // attaque annoncée dont le héros doit sortir : celle qui frappe le plus tôt
  dodgeZone(h) {
    if (!this.dodgeOn(h)) return null;
    let best = null;
    for (const z of this.zones) if (TELE.has(z.kind) && z.t > 0 && this.inTele(z, h.x, h.y, 14) && (!best || z.t < best.t)) best = z;
    return best;
  },
  // le point (x, y) est-il dans une attaque annoncée ? (pour ne pas y entrer en allant vers sa cible)
  teleDanger(x, y) {
    for (const z of this.zones) if (TELE.has(z.kind) && z.t > 0 && this.inTele(z, x, y, 8)) return true;
    return false;
  },
  // point de sortie le plus proche de la zone
  escapePoint(z, h) {
    const M = 34, side = h.nid % 2 ? 1 : -1;
    if (z.kind === 'tline') {
      const dx = z.x2 - z.x, dy = z.y2 - z.y, L = Math.hypot(dx, dy) || 1;
      const k = U.clamp(((h.x - z.x) * dx + (h.y - z.y) * dy) / (L * L), 0, 1);
      const cx = z.x + dx * k, cy = z.y + dy * k;
      let nx = h.x - cx, ny = h.y - cy, n = Math.hypot(nx, ny);
      if (n < 1) { nx = (-dy / L) * side; ny = (dx / L) * side; n = 1; }
      return { x: cx + (nx / n) * (z.r + M), y: cy + (ny / n) * (z.r + M) };
    }
    let u = h.x - z.x, v = (h.y - z.y) / SQ, d = Math.hypot(u, v);
    // en plein centre : on sort du côté opposé à la tour (ou au hasard)
    if (d < 1) { const a = Math.atan2(z.y - WORLD.CY, z.x - WORLD.CX) + side * 0.5; u = Math.cos(a); v = Math.sin(a); d = 1; }
    const ang = Math.atan2(v, u);
    const at = (a, dist) => ({ x: z.x + Math.cos(a) * dist, y: z.y + Math.sin(a) * dist * SQ });
    switch (z.kind) {
      case 'tring': return d < (z.ri + z.r) / 2 && z.ri > 50 ? at(ang, Math.max(0, z.ri - M)) : at(ang, z.r + M);
      case 'tcone': {
        if (d > z.r * 0.72) return at(ang, z.r + M);
        const s = angDiff(ang, z.a) >= 0 ? 1 : -1;
        return at(z.a + s * (z.half + 0.45), Math.max(70, d));
      }
      case 'tcross': {
        let best = null, bd = Infinity;
        for (let k = 0; k < 4; k++) {
          const a = z.a + (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
          const t = u * c + v * s, p = -u * s + v * c;
          if (t < -z.w - 14 || t > z.r + 14 || Math.abs(p) > z.w + 14) continue;
          const sg = p >= 0 ? 1 : -1, np = sg * (z.w + M), tt = Math.max(t, z.w + M); // sur le côté de la fissure (hors du centre)
          const gu = tt * c - np * s, gv = tt * s + np * c;
          const dd = (gu - u) ** 2 + (gv - v) ** 2;
          if (dd < bd) { bd = dd; best = { x: z.x + gu, y: z.y + gv * SQ }; }
        }
        return best || { x: h.x, y: h.y };
      }
      default: return at(ang, z.r + M);
    }
  }
};
