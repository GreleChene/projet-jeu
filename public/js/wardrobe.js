'use strict';
/*
 * Onglet « 👗 Garde-robe » (rubrique Héros) : boutique de cosmétiques (Grêlons), cosmétiques des succès, des boss
 * de la défense de tour, du mode solo (mini-jeux, Bastion), de l'hiver, des abonnés Twitch et des glaçons.
 * Aperçu animé (avec les effets du stream), cosmétiques portés, styles enregistrés. Purement visuel : aucune statistique.
 * Données : GameData.WARDROBE ; état du joueur : me.wardrobe (server/wardrobe.js publicState).
 */
(function () {
  const GD = window.GameData, A = window.Art, W = GD.WARDROBE;
  const { api, $, el, toast, ask, askText } = window.UI;
  const me = () => (window.PlayerApp && window.PlayerApp.me()) || null;
  const view = () => $('[data-view="wardrobe"]');
  const shown = () => { const v = view(); return !!v && !v.classList.contains('hidden'); };
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } };
  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
  const hail = () => el('span', { class: 'hail', 'aria-hidden': 'true' });

  const SLOT_IDS = Object.keys(W.SLOTS), SRC_IDS = Object.keys(W.SOURCES), IDS = Object.keys(W.ITEMS);
  const ORDER = Object.fromEntries(IDS.map((id, i) => [id, SLOT_IDS.indexOf(W.ITEMS[id].slot) * 10000 + SRC_IDS.indexOf(W.ITEMS[id].src) * 1000 + i]));
  const EFFECTS = ['trace', 'aura', 'ultime', 'entree'];
  // première manche (partie classique) où apparaît chaque boss
  const BOSS_WAVE = {};
  for (const [w, ts] of Object.entries(GD.BOSS_WAVES)) for (const t of ts) if (!BOSS_WAVE[t]) BOSS_WAVE[t] = Number(w);

  let fSlot = load('wrSlot', 'tout'), fSrc = load('wrSrc', 'tout'), ownedOnly = !!load('wrOwned', false);
  let tryId = null;        // cosmétique essayé dans l'aperçu (sans le porter)
  let walking = true;      // aperçu : le héros marche (traces de pas)
  let fresh = new Set();   // cosmétiques reçus depuis la dernière visite (« NOUVEAU »)
  let fx = [], fxSt = {}, autoAt = 0;

  /* ---------------- état ---------------- */
  const WS = () => (me() && me().wardrobe) || { own: {}, eq: {}, presets: [], boss: {}, sub: 0, season: null };
  const owned = (id) => !!WS().own[id];
  const wornSlots = (id) => Object.entries(WS().eq).filter(([, v]) => v === id).map(([k]) => k);
  const overOf = (id) => { const it = W.ITEMS[id]; return it ? { [it.slot === 'teinture' ? 'dyeMain' : it.slot]: id } : {}; };
  const myCos = () => GD.wardrobeCos(WS().eq);
  const previewCos = () => GD.wardrobeCos({ ...WS().eq, ...(tryId ? overOf(tryId) : {}) });
  const isMounted = (m) => !!(m && GD.CLASSES[m.cls] && GD.CLASSES[m.cls].mount && GD.ultUnlocked(m.skills, m.cls));

  // nouveaux cosmétiques (pastille de l'onglet)
  function unseen() { const seen = new Set(load('wrSeen', [])); return Object.keys(WS().own).filter((id) => W.ITEMS[id] && !seen.has(id)); }
  function updateBadge() {
    const b = $('#wrBadge');
    if (!b || !me()) return;
    const n = unseen().length;
    b.textContent = n ? String(n) : '';
    b.classList.toggle('hidden', !n);
  }

  // condition pour un cosmétique non possédé
  function lockInfo(it) {
    const m = me(), S = WS();
    if (it.allSlot) { // licorne : abonné + toutes les autres montures
      const others = IDS.filter((id) => W.ITEMS[id] !== it && W.ITEMS[id].slot === it.slot), have = others.filter((id) => S.own[id]).length;
      return { text: `Débloque d’abord toutes les autres ${W.SLOTS[it.slot].name.toLowerCase()} (${others.map((id) => W.ITEMS[id].name).join(', ')})${it.sub ? `, et sois abonné à la chaîne Twitch avec ton compte lié${S.sub ? ' ✓' : ''}` : ''}`, v: have, goal: others.length };
    }
    if (it.ach) {
      const a = GD.ACHIEVEMENTS.find((x) => x.id === it.ach);
      if (!a) return { text: 'Succès inconnu' };
      return { text: `Succès « ${a.name} » : ${a.desc}`, v: Math.max(0, (m.ach && m.ach.v && m.ach.v[a.stat]) || 0), goal: a.goal };
    }
    if (it.boss) { const d = GD.MOBS[it.boss]; return { text: `Boss de la défense de tour : ${d ? d.name : '?'} (manche ${BOSS_WAVE[it.boss] || '?'} d’une partie classique) — sois dans la partie quand il tombe` }; }
    if (it.sub) return { text: 'Abonne-toi à la chaîne Twitch (palier 1 ou Prime suffit) avec ton compte lié (onglet Compte)' };
    if (it.src === 'glacon') return { text: `Rare : ${Math.round(W.GLACON_CHANCE * 100)} % de chance à chaque glaçon ouvert (jamais en double)` };
    if (it.src === 'saison' && S.season !== 'hiver') return { text: 'Revient en boutique pendant l’hiver (décembre à février)' };
    return null;
  }
  const buyable = (it) => it.src === 'boutique' || (it.src === 'saison' && WS().season === 'hiver');

  /* ---------------- actions ---------------- */
  async function call(path, body, okText) {
    try {
      const r = await api(path, { body });
      if (r.user && window.PlayerApp) window.PlayerApp.setUser(r.user);
      if (okText) toast(okText);
      return true;
    } catch (e) { toast(e.message); return false; }
  }
  async function buy(id) {
    const it = W.ITEMS[id], m = me();
    if ((m.gold || 0) < it.price) return toast(`Il te manque ${fmt(it.price - (m.gold || 0))} Grêlons.`);
    if (!(await ask(`Acheter « ${it.name} » pour ${fmt(it.price)} Grêlons ?\nC’est purement visuel : tes statistiques ne changent pas.`, { title: '👗 Garde-robe', ok: 'Acheter' }))) return;
    if (await call('/api/me/wardrobe/buy', { id }, `👗 « ${it.name} » ajouté à ta garde-robe !`)) {
      if (window.GameAudio) window.GameAudio.sfx('open');
      fresh.add(id);
      const slot = it.slot === 'teinture' ? 'dyeMain' : it.slot;
      if (!WS().eq[slot]) equip(slot, id, true); // emplacement libre : porté tout de suite
    }
  }
  function equip(slot, id, quiet) {
    if (tryId && (!id || tryId === id)) tryId = null;
    return call('/api/me/wardrobe/equip', { slot, id: id || null }, quiet ? null : id ? `✓ « ${W.ITEMS[id].name} » porté (visible sur le stream)` : 'Retiré');
  }
  async function preset(action, i, name) {
    const p = WS().presets[i];
    if (action === 'save' && p && !(await ask(`Remplacer le style « ${p.name} » par ton apparence actuelle ?`, { title: '💾 Mes styles', ok: 'Remplacer' }))) return;
    if (action === 'delete' && !(await ask(`Supprimer le style « ${p.name} » ?`, { title: '💾 Mes styles', ok: 'Supprimer', danger: true }))) return;
    const txt = { save: '💾 Style enregistré', load: `✓ Style « ${p ? p.name : ''} » porté`, rename: 'Renommé', delete: 'Supprimé' }[action];
    if (action === 'load') tryId = null;
    call('/api/me/wardrobe/preset', { action, i, name }, txt);
  }
  function tryOn(id) {
    tryId = tryId === id ? null : id;
    autoAt = 0;
    render();
    if (tryId) playEffect(W.ITEMS[id].slot);
    const pv = $('#wrArt');
    if (tryId && pv && pv.getBoundingClientRect().top < 0) pv.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ---------------- aperçu animé ---------------- */
  const PV = { w: 280, h: 280, scale: 3 };
  let pvCtx = null, last = 0, t = 0;
  function pvPos(mounted) { return { x: PV.w / 2, y: PV.h * 0.86, top: A.heroTop(PV.scale, mounted) }; }
  const emitPv = (o) => { o.t = 0; fx.push(o); };
  function playEffect(kind) {
    const m = me();
    if (!m) return;
    const cos = previewCos(), mt = isMounted(m) || !!(cos && cos.mo), p = pvPos(mt);
    if (kind === 'ultime') A.cosUlt(cos, p.x, p.y, p.top, emitPv);
    if (kind === 'entree') A.cosEntrance(cos, p.x, p.y, p.top, emitPv);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - (last || now)) / 1000));
    last = now;
    const m = me(), cv = $('#wrArt');
    if (!m || !cv || !shown()) return;
    if (!pvCtx || pvCtx.canvas !== cv) {
      const dpr = window.devicePixelRatio || 1;
      cv.width = PV.w * dpr; cv.height = PV.h * dpr; cv.style.width = PV.w + 'px'; cv.style.height = PV.h + 'px';
      pvCtx = cv.getContext('2d'); pvCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    t += dt;
    const ctx = pvCtx, cos = previewCos(), it = tryId && W.ITEMS[tryId];
    const forceMount = !!(cos && cos.mo) && !isMounted(m); // essayer une monture : le cheval apparaît même sans ultime
    const mt = isMounted(m) || forceMount, p = pvPos(mt);
    // l'effet essayé (ultime, entrée) se rejoue toutes les 3,5 s
    if (it && (it.slot === 'ultime' || it.slot === 'entree')) { autoAt += dt; if (autoAt > 3.5) { autoAt = 0; playEffect(it.slot); } }
    ctx.clearRect(0, 0, PV.w, PV.h);
    A.drawCosAura(ctx, p.x, p.y, p.top, cos, t, 1);
    A.drawHero(ctx, p.x, p.y, { cls: m.cls, look: m.look, gear: window.PlayerApp.myGear(), cos, t, scale: PV.scale, facing: 0, moving: walking, mounted: mt, mountPx: forceMount ? 'horse' : undefined });
    A.cosTick(cos, fxSt, p.x, p.y, p.top, dt, walking, t, emitPv);
    // le héros « avance » : traces et étincelles glissent vers l'arrière
    if (walking) for (const f of fx) if (f.k === 'part' || f.k === 'glyph') f.x -= 55 * dt;
    fx = A.stepCosFx(fx, dt);
    for (const f of fx) A.drawCosFx(ctx, f);
  }
  requestAnimationFrame(frame);

  // vignette d'un cosmétique : le héros avec ce seul cosmétique (effets : instantané de l'effet)
  function drawThumb(cv, id) {
    const it = W.ITEMS[id], m = me(), dpr = window.devicePixelRatio || 1, w = 96, h = 96;
    cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cos = GD.wardrobeCos(overOf(id)), mount = it.slot === 'monture';
    const scale = mount ? 0.7 : 1.4, x = w / 2 + (mount ? 6 : 0), y = h * 0.88, top = A.heroTop(scale, mount);
    if (it.slot === 'aura') A.drawCosAura(ctx, x, y, top, cos, 0.6, 0);
    A.drawHero(ctx, x, y, { cls: m.cls, look: m.look, gear: window.PlayerApp.myGear(), cos, t: 0, moving: false, facing: 0, scale, mounted: mount, mountPx: mount ? 'horse' : undefined });
    if (it.slot === 'teinture') { ctx.fillStyle = it.color; ctx.strokeStyle = '#120c0a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(16, 16, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    if (!EFFECTS.includes(it.slot)) return;
    let list = [];
    const st = {}, emit = (o) => { o.t = 0; list.push(o); };
    if (it.slot === 'ultime') { A.cosUlt(cos, x, y, top, emit); list = A.stepCosFx(list, 0.28); }
    else if (it.slot === 'entree') { A.cosEntrance(cos, x, y, top, emit); list = A.stepCosFx(list, 0.2); }
    else for (let i = 0; i < 16; i++) { A.cosTick(cos, st, x, y, top, 0.05, it.slot === 'trace', i * 0.05, emit); for (const f of list) if (f.k === 'part' || f.k === 'glyph') f.x -= 2.6; list = A.stepCosFx(list, 0.05); }
    for (const f of list) A.drawCosFx(ctx, f);
  }

  /* ---------------- rendu ---------------- */
  function lockLine(L) {
    return el('div', { class: 'wr-lock' }, '🔒 ', L.text,
      L.goal ? el('div', { class: 'ach-prog' }, el('div', { class: 'bar' }, el('span', { style: `width:${Math.min(100, Math.round(100 * L.v / L.goal))}%` })), el('span', { class: 'tiny muted' }, `${fmt(Math.min(L.v, L.goal))} / ${fmt(L.goal)}`)) : '');
  }
  function card(id) {
    const it = W.ITEMS[id], m = me(), S = WS(), have = owned(id), worn = wornSlots(id), src = W.SOURCES[it.src];
    const cv = el('canvas', { class: 'wr-thumb', width: 96, height: 96 });
    drawThumb(cv, id);
    const acts = [];
    if (have && it.slot === 'teinture') {
      for (const [slot, label] of [['dyeMain', 'Principale'], ['dyeTrim', 'Bordures']]) {
        const on = S.eq[slot] === id;
        acts.push(el('button', { class: 'small' + (on ? ' primary' : ''), title: on ? 'Retirer cette teinture' : `Teindre la couleur ${label.toLowerCase()} de ton armure`, onclick: () => equip(slot, on ? null : id) }, (on ? '✓ ' : '') + label));
      }
    } else if (have) acts.push(el('button', { class: 'small' + (worn.length ? ' primary' : ''), onclick: () => equip(it.slot, worn.length ? null : id) }, worn.length ? '✓ Porté' : 'Porter'));
    else if (buyable(it)) acts.push(el('button', { class: 'small primary', disabled: (m.gold || 0) < it.price, title: (m.gold || 0) < it.price ? 'Pas assez de Grêlons' : 'Acheter', onclick: () => buy(id) }, hail(), fmt(it.price)));
    acts.push(el('button', { class: 'small' + (tryId === id ? ' selected' : ''), title: 'Voir ce cosmétique sur ton héros dans l’aperçu', onclick: () => tryOn(id) }, tryId === id ? '👁 Essayé' : '👁 Essayer'));
    const lock = have ? null : lockInfo(it);
    return el('div', { class: 'wr-card' + (have ? ' owned' : '') + (worn.length ? ' worn' : '') + (tryId === id ? ' trying' : ''), 'data-id': id },
      fresh.has(id) ? el('span', { class: 'ach-new' }, 'NOUVEAU') : '',
      cv,
      el('div', { class: 'wr-body' },
        el('div', { class: 'wr-name' }, it.name),
        el('div', { class: 'tiny muted' }, `${W.SLOTS[it.slot].icon} ${W.SLOTS[it.slot].one} · ${src.icon} ${src.name}`),
        have ? el('div', { class: 'tiny wr-have' }, '✓ Dans ta garde-robe') : lock ? lockLine(lock) : it.src === 'saison' ? el('div', { class: 'tiny wr-season' }, '❄️ En boutique tout l’hiver') : '',
        el('div', { class: 'wr-actions' }, ...acts)));
  }

  function wornBox() {
    const S = WS(), chips = [];
    for (const [slot, id] of Object.entries(S.eq)) {
      const it = W.ITEMS[id];
      if (!it) continue;
      const label = slot === 'dyeMain' ? 'Principale' : slot === 'dyeTrim' ? 'Bordures' : W.SLOTS[slot].one;
      chips.push(el('span', { class: 'chip wr-chip', title: label },
        it.slot === 'teinture' ? el('span', { class: 'wr-swatch', style: `background:${it.color}` }) : W.SLOTS[it.slot].icon + ' ', `${label} : ${it.name} `,
        el('button', { class: 'wr-x', title: 'Retirer', onclick: () => equip(slot, null) }, '✕')));
    }
    return el('div', { class: 'wr-worn' }, chips.length ? chips : el('span', { class: 'small muted' }, 'Aucun cosmétique porté : choisis-en dans la liste.'));
  }

  function presetsBox() {
    const S = WS();
    return el('div', { class: 'wr-presets' },
      el('h3', {}, '💾 Mes styles'),
      el('p', { class: 'tiny muted' }, 'Enregistre ton apparence (couleurs, visage) et tes cosmétiques portés, puis remets-les en un clic.'),
      ...Array.from({ length: W.PRESETS }, (_, i) => {
        const p = S.presets[i];
        return el('div', { class: 'row wr-preset' },
          el('b', {}, p ? p.name : `Style ${i + 1}`), el('span', { class: 'tiny muted' }, p ? `${Object.keys(p.eq || {}).length} cosmétique(s)` : 'vide'), el('span', { class: 'spacer' }),
          p ? el('button', { class: 'small primary', onclick: () => preset('load', i) }, 'Porter') : '',
          el('button', { class: 'small', onclick: () => preset('save', i) }, p ? 'Remplacer' : 'Enregistrer'),
          p ? el('button', { class: 'small', title: 'Renommer', onclick: async () => { const n = await askText('Nom du style :', p.name, { title: '💾 Mes styles' }); if (n) preset('rename', i, n); } }, '✎') : '',
          p ? el('button', { class: 'small danger', title: 'Supprimer', onclick: () => preset('delete', i) }, '🗑') : '');
      }));
  }

  function render() {
    const v = view(), m = me();
    updateBadge();
    if (!v || !m || !m.wardrobe) return;
    const S = WS(), nOwn = Object.keys(S.own).filter((id) => W.ITEMS[id]).length;
    const list = IDS.filter((id) => (fSlot === 'tout' || W.ITEMS[id].slot === fSlot) && (fSrc === 'tout' || W.ITEMS[id].src === fSrc) && (!ownedOnly || owned(id)))
      .sort((a, b) => (fresh.has(b) - fresh.has(a)) || ORDER[a] - ORDER[b]);
    const fbtn = (cur, k, label, set) => el('button', { class: 'small' + (cur === k ? ' selected' : ''), onclick: () => set(k) }, label);
    const setSlot = (k) => { fSlot = k; keep('wrSlot', k); render(); }, setSrc = (k) => { fSrc = k; keep('wrSrc', k); render(); };
    const cos = previewCos(), tr = tryId && W.ITEMS[tryId];
    const scrollY = window.scrollY;
    v.replaceChildren(el('div', { class: 'grid two wr-layout' },
      el('div', { class: 'panel wr-side' },
        el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '👗 Garde-robe'), el('span', { class: 'spacer' }), el('span', { class: 'chip', title: 'Cosmétiques possédés' }, `${nOwn} / ${IDS.length}`)),
        el('p', { class: 'small muted' }, 'Purement visuel : aucune statistique. Ton style est visible sur le stream (effets compris), en expédition et partout sur le site.'),
        el('canvas', { id: 'wrArt', class: 'preview wr-preview', width: PV.w, height: PV.h }),
        tr ? el('div', { class: 'wr-trying' }, el('span', { class: 'small' }, `👁 Essai : ${tr.name}`), el('button', { class: 'small', onclick: () => tryOn(tryId) }, 'Arrêter l’essai')) : '',
        el('div', { class: 'row wr-play' },
          el('button', { class: 'small' + (walking ? ' selected' : ''), title: 'Faire marcher le héros (traces de pas)', onclick: () => { walking = !walking; render(); } }, walking ? '👣 Marche' : '🧍 Immobile'),
          el('button', { class: 'small', disabled: !(cos && cos.ul), title: 'Rejouer l’effet d’ultime', onclick: () => playEffect('ultime') }, '💥 Ultime'),
          el('button', { class: 'small', disabled: !(cos && cos.en), title: 'Rejouer l’entrée en scène', onclick: () => playEffect('entree') }, '🎬 Entrée')),
        el('h3', {}, '✨ Porté en ce moment'),
        wornBox(),
        presetsBox(),
        el('p', { class: 'tiny muted' }, '🛒 Boutique : en Grêlons · 🏅 Succès · 👹 Boss de la défense de tour · 🎲 Mode solo (mini-jeux, Bastion) · ❄️ Hiver : en boutique de décembre à février · 💜 Abonnés Twitch (dès le palier 1) · 🧊 Rare dans les glaçons. Couleurs de peau, cheveux et cape : onglet 🎨 Personnalisation.')),
      el('div', { class: 'panel wr-main' },
        el('div', { class: 'row' }, el('h3', { style: 'margin:0' }, 'Catalogue'), el('span', { class: 'spacer' }), el('span', { class: 'chip', title: 'Tes Grêlons' }, hail(), fmt(m.gold))),
        el('div', { class: 'wr-filters' }, fbtn(fSlot, 'tout', 'Tout', setSlot), ...SLOT_IDS.map((k) => fbtn(fSlot, k, `${W.SLOTS[k].icon} ${W.SLOTS[k].name}`, setSlot))),
        el('div', { class: 'wr-filters' }, fbtn(fSrc, 'tout', 'Toutes les sources', setSrc), ...SRC_IDS.map((k) => fbtn(fSrc, k, `${W.SOURCES[k].icon} ${W.SOURCES[k].name}`, setSrc)),
          el('label', { class: 'small wr-owned' }, el('input', { type: 'checkbox', checked: ownedOnly, onchange: (e) => { ownedOnly = e.target.checked; keep('wrOwned', ownedOnly); render(); } }), ' Possédés seulement')),
        list.length ? el('div', { class: 'wr-grid' }, ...list.map(card)) : el('p', { class: 'muted' }, 'Aucun cosmétique ne correspond à ces filtres.'))));
    pvCtx = null; // nouveau canvas d'aperçu
    if (Math.abs(window.scrollY - scrollY) > 2) window.scrollTo({ top: scrollY });
  }

  // ouverture de l'onglet : les nouveaux cosmétiques sont marqués « NOUVEAU » pour cette visite, puis vus
  function onShow() {
    const n = unseen();
    for (const id of n) fresh.add(id);
    keep('wrSeen', Object.keys(WS().own).filter((id) => W.ITEMS[id]));
    render();
  }
  let wasShown = false;
  function watch() {
    const v = view();
    if (!v) return;
    new MutationObserver(() => { const s = shown(); if (s && !wasShown) onShow(); wasShown = s; }).observe(v, { attributes: true, attributeFilter: ['class'] });
  }
  watch();

  window.WardrobeTab = { render: () => { if (shown()) render(); else updateBadge(); }, myCos };
})();
