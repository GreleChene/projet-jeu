/* Panneau « 🎮 Mon héros » de la page du stream : un joueur connecté qui regarde la bataille sur /stream peut
 * voter (vote d'équipe), régler toute l'IA de son héros (posture, cible, ultime, côté à garder) sans repasser par la page joueur,
 * et prendre le contrôle de son héros (déplacement, attaque ciblée, esquive, ultime : 'ctl:on' / 'ctl').
 * - jamais dans OBS (window.obsstudio), ni avec ?hud=0 dans l'adresse, ni pour un visiteur non connecté ;
 * - repliable (retenu par le navigateur) ;
 * - données : l'état du joueur envoyé par le serveur ('state', comme sur la page joueur) sur la connexion du stream
 *   (window.StreamSocket) ; vote par 'vote', rejoindre par 'join', IA par PUT /api/me/ai. */
(function () {
  'use strict';
  const GD = window.GameData;
  if (window.obsstudio || /[?&](hud=0|obs=1)\b/.test(location.search)) return;
  const socket = window.StreamSocket;
  if (!socket) return;

  let me = null, live = null, open = true, busy = false, sig = '';
  // petit écran (téléphone, petite fenêtre) : le panneau démarre replié, sauf si le joueur l'a déjà ouvert
  const SMALL = 900;
  let saved = null;
  try { saved = localStorage.getItem('streamHud'); } catch (e) { /* stockage indisponible */ }
  open = saved ? saved !== 'ferme' : window.innerWidth >= SMALL;

  // petit utilitaire de création d'éléments (texte toujours en texte)
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false && c !== '') e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  const root = el('div', { class: 'shud', id: 'streamHud' });
  let toastT = null;
  function toast(t) {
    const n = root.querySelector('.shud-toast');
    if (!n) return;
    n.textContent = t; n.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => n.classList.remove('on'), 2200);
  }

  async function api(path, method, body) {
    const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let d = {};
    try { d = await r.json(); } catch (e) { /* vide */ }
    if (!r.ok) throw new Error(d.error || 'Erreur ' + r.status);
    return d;
  }

  async function setAI(key, val) {
    if (busy || !me || me.ai[key] === val) return;
    busy = true;
    try { me = (await api('/api/me/ai', 'PUT', { [key]: val })).user; toast(`🧠 ${GD.AI_OPTIONS[key][val]}`); } catch (e) { toast(e.message); }
    busy = false; render(true);
  }
  const setZone = (zone) => setAI('zone', zone);
  // posture, cible, ultime : listes déroulantes compactes
  const AI_ROWS = [['stance', '🛡️ Posture'], ['target', '🎯 Cible'], ['ult', '✨ Ultime'], ['dodge', '🤸 Esquive']];
  function aiSelects() {
    return el('div', { class: 'shud-ai' }, ...AI_ROWS.map(([key, label]) => el('label', { class: 'shud-ai-row' }, el('span', {}, label),
      el('select', { disabled: busy, onchange: (e) => setAI(key, e.target.value) }, ...Object.entries(GD.AI_OPTIONS[key]).map(([val, txt]) =>
        el('option', { value: val, selected: String(me.ai && me.ai[key]) === String(val) }, txt))))));
  }

  // boussole du côté à garder : nord en haut, ouest à gauche…
  function compass() {
    const cur = (me.ai && me.ai.zone) || 'libre';
    const b = (zone, label, cls) => el('button', { class: 'shud-dir ' + cls + (cur === zone ? ' on' : ''), title: GD.AI_OPTIONS.zone[zone], disabled: busy, onclick: () => setZone(zone) }, label);
    return el('div', { class: 'shud-compass' },
      b('nord', 'N', 'n'), b('ouest', 'O', 'o'), b('libre', '✦', 'c'), b('est', 'E', 'e'), b('sud', 'S', 's'));
  }

  // colonne réservée à droite tant que le panneau est ouvert : la scène du stream se redimensionne à côté (stream.js, fit)
  function reserve() {
    const w = me && open && root.isConnected ? Math.ceil(root.getBoundingClientRect().width) + 24 : 0;
    if (w === (window.StreamReserve || 0)) return;
    window.StreamReserve = w;
    if (window.StreamFit) window.StreamFit();
  }
  window.addEventListener('resize', reserve);
  function render(force) { paint(force); reserve(); }
  function paint(force) {
    if (!me) { root.remove(); return; }
    if (!root.isConnected) document.body.append(root);
    const r = live && live.run, h = live && live.hero, v = live && live.vote;
    const s = JSON.stringify([open, me.ai, ctl.on, ctl.busy, r && [r.phase, r.canJoin], h && [h.alive, h.hasUlt, h.ultName, h.ctl, h.dodgeIn > 0], v && [v.options, v.counts, v.mine]]);
    if (s === sig && !force) { updHp(h); return; }
    sig = s;
    const head = el('div', { class: 'shud-head' },
      el('b', {}, '🎮 ', me.pseudo),
      window.GameAudio ? el('button', { class: 'shud-fold', title: 'Couper / remettre le son (même réglage que le bouton 🔊 de la page joueur)', onclick: (e) => { window.GameAudio.toggle(); e.currentTarget.textContent = window.GameAudio.icon(); } }, window.GameAudio.icon()) : '',
      el('button', { class: 'shud-fold', title: open ? 'Replier' : 'Déplier', onclick: () => { open = !open; try { localStorage.setItem('streamHud', open ? 'ouvert' : 'ferme'); } catch (e) { /* */ } render(true); } }, open ? '–' : '+'));
    if (!open) { root.replaceChildren(head, el('div', { class: 'shud-toast' })); root.classList.add('folded'); return; }
    root.classList.remove('folded');
    const parts = [head];
    // héros
    if (h) {
      parts.push(el('div', { class: 'shud-hp' }, el('span', {}), el('i', {})));
      // ultime : seulement s'il est débloqué
      if (h.hasUlt) parts.push(el('div', { class: 'shud-hp shud-ult' }, el('span', {}), el('i', {})));
      parts.push(ctlBlock(h)); // contrôle manuel
    } else if (r && r.canJoin) {
      parts.push(el('button', { class: 'shud-join', onclick: () => socket.emit('join', (a) => toast(a && a.error ? a.error : '⚔️ Ton héros rejoint la bataille !')) }, '⚔️ Rejoindre la bataille'));
    } else {
      parts.push(el('div', { class: 'shud-note' }, r && (r.phase === 'wave' || r.phase === 'intermission') ? 'Ton héros n’est pas dans cette bataille.' : 'Aucune bataille en cours.'));
    }
    // IA du héros (appliquée tout de suite, même en pleine bataille), puis le côté à garder
    parts.push(el('div', { class: 'shud-sub' }, '🧠 IA du héros'), aiSelects());
    parts.push(el('div', { class: 'shud-sub' }, '🧭 Côté à garder'), compass(),
      el('div', { class: 'shud-note' }, GD.AI_OPTIONS.zone[(me.ai && me.ai.zone) || 'libre']));
    // vote d'équipe
    if (v && h) {
      parts.push(el('div', { class: 'shud-sub' }, '🗳️ Vote de l’équipe'));
      for (const o of v.options) {
        const up = GD.UPGRADES[o.id];
        if (!up) continue;
        const paid = o.cost && Object.keys(o.cost).length > 0, n = (v.counts && v.counts[o.id]) || 0;
        parts.push(el('button', { class: 'shud-vote' + (v.mine === o.id ? ' on' : '') + (o.id === 'pact' ? ' pact' : ''), disabled: o.afford === false, title: up.desc, onclick: () => { socket.emit('vote', o.id); toast(`🗳️ ${up.name}`); } },
          el('span', { class: 'ic' }, up.icon),
          el('span', { class: 'nm' }, up.name, paid ? el('small', {}, GD.costText(o.cost)) : ''),
          el('span', { class: 'ct' }, String(n))));
      }
    }
    parts.push(el('div', { class: 'shud-toast' }));
    root.replaceChildren(...parts);
    updHp(h);
  }
  // barre de PV mise à jour sur place (pas de reconstruction du panneau : un clic n'est jamais perdu)
  function updHp(h) {
    const bar = root.querySelector('.shud-hp');
    if (!bar || !h) return;
    const pct = Math.max(0, Math.min(100, (100 * h.hp) / h.maxHp));
    bar.firstChild.style.width = pct + '%';
    bar.firstChild.style.background = h.alive ? (pct > 35 ? '#5cb84a' : '#e2504c') : '#8a8494';
    bar.lastChild.textContent = h.alive ? `❤️ ${h.hp} / ${h.maxHp}` : '☠️ Mort';
    const ult = root.querySelector('.shud-ult');
    if (ult) {
      const u = Math.max(0, Math.min(1, h.ult || 0)), ready = u >= 1;
      ult.firstChild.style.width = Math.round(u * 100) + '%';
      ult.classList.toggle('ready', ready);
      ult.lastChild.textContent = `✨ ${h.ultName || 'Ultime'}${ready ? ' — PRÊT !' : ` ${Math.floor(u * 100)} %`}`;
    }
  }

  /* ---- contrôle manuel du héros : ZQSD / flèches (joystick sur téléphone), clic gauche = attaque ciblée,
     Espace = esquive, E = ultime ; l'IA reprend la main après un moment sans commande ---- */
  const CT = GD.CONTROL;
  const ctl = { on: false, keys: new Set(), fire: false, ax: NaN, ay: NaN, joy: [0, 0], was: false, busy: false };
  const KEYS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
  const typing = (e) => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
  function moveVec() {
    let x = ctl.joy[0], y = ctl.joy[1];
    for (const k of ctl.keys) { const v = KEYS[k]; if (v) { x += v[0]; y += v[1]; } }
    const l = Math.hypot(x, y);
    return l > 1 ? [x / l, y / l] : [x, y];
  }
  function send(extra) {
    if (!ctl.on) return;
    const [mx, my] = moveVec();
    socket.emit('ctl', { mx: +mx.toFixed(2), my: +my.toFixed(2), ax: Math.round(ctl.ax), ay: Math.round(ctl.ay), fire: ctl.fire, auto: coarse, ...(extra || {}) });
  }
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches; // téléphone / tablette : attaque automatique
  // 15 envois par seconde tant qu'une commande est active (et un dernier pour l'arrêt)
  setInterval(() => {
    if (!ctl.on) return;
    const [mx, my] = moveVec(), active = !!(mx || my || ctl.fire);
    if (active || ctl.was) send();
    ctl.was = active;
  }, 66);
  async function setCtl(on) {
    if (ctl.busy) return;
    ctl.busy = true;
    socket.emit('ctl:on', on, (r) => {
      ctl.busy = false;
      if (r && r.error) { toast(r.error); return; }
      ctl.on = on; ctl.since = Date.now(); ctl.keys.clear(); ctl.fire = false; ctl.joy = [0, 0];
      toast(on ? '🎮 Tu contrôles ton héros !' : '🤖 L’IA reprend la main');
      pad(); render(true);
    });
    setTimeout(() => { ctl.busy = false; }, 3000);
  }
  window.addEventListener('keydown', (e) => {
    if (!ctl.on || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (KEYS[e.code]) { ctl.keys.add(e.code); e.preventDefault(); send(); }
    else if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) send({ dodge: true }); }
    else if (e.code === 'KeyE') { e.preventDefault(); if (!e.repeat) send({ ult: true }); }
  });
  window.addEventListener('keyup', (e) => { if (KEYS[e.code] && ctl.keys.delete(e.code)) send(); });
  window.addEventListener('blur', () => { ctl.keys.clear(); ctl.fire = false; ctl.joy = [0, 0]; });
  // visée et attaque ciblée : clic gauche maintenu (ou doigt posé) sur la carte
  function aimAt(e) { const V = window.StreamView; if (!V) return; const p = V.toWorld(e.clientX, e.clientY); ctl.ax = p.x; ctl.ay = p.y; }
  const view = document.getElementById('view');
  if (view) {
    view.addEventListener('pointerdown', (e) => { if (!ctl.on || (e.pointerType === 'mouse' && e.button !== 0)) return; aimAt(e); ctl.fire = true; send(); });
    view.addEventListener('contextmenu', (e) => { if (ctl.on) e.preventDefault(); });
  }
  window.addEventListener('pointermove', (e) => { if (ctl.on && (ctl.fire || e.pointerType === 'mouse')) aimAt(e); });
  window.addEventListener('pointerup', () => { if (ctl.fire) { ctl.fire = false; send(); } });
  // téléphone / tablette : joystick à gauche, esquive et ultime à droite
  const touchUI = el('div', { class: 'shud-pad' },
    el('div', { class: 'shud-joy' }, el('div', { class: 'shud-knob' })),
    el('div', { class: 'shud-padbtns' },
      el('button', { class: 'shud-pbtn', onclick: () => send({ dodge: true }) }, '💨', el('small', {}, 'Esquive')),
      el('button', { class: 'shud-pbtn', onclick: () => send({ ult: true }) }, '✨', el('small', {}, 'Ultime'))));
  const joy = touchUI.querySelector('.shud-joy'), knob = touchUI.querySelector('.shud-knob');
  let joyId = null;
  function joyMove(e) {
    const r = joy.getBoundingClientRect(), R = r.width / 2;
    let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R;
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    ctl.joy = [Math.abs(x) < 0.15 ? 0 : x, Math.abs(y) < 0.15 ? 0 : y];
    knob.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`;
  }
  joy.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); joyMove(e); send(); e.stopPropagation(); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
  const joyEnd = (e) => { if (e.pointerId !== joyId) return; joyId = null; ctl.joy = [0, 0]; knob.style.transform = ''; send(); };
  joy.addEventListener('pointerup', joyEnd); joy.addEventListener('pointercancel', joyEnd);
  function pad() { if (ctl.on && coarse) { if (!touchUI.isConnected) document.body.append(touchUI); } else touchUI.remove(); }
  // panneau : bouton « prendre le contrôle / rendre la main » et aide des commandes
  function ctlBlock(h) {
    if (!h || !h.alive) return '';
    // le serveur a rendu la main à l'IA (inactivité) : après un court délai, le temps que l'état suive
    if (ctl.on && !h.ctl && Date.now() - (ctl.since || 0) > 4000) { ctl.on = false; pad(); toast('🤖 L’IA a repris la main (aucune commande depuis un moment)'); }
    return el('div', { class: 'shud-ctl' },
      el('button', { class: 'shud-ctlbtn' + (ctl.on ? ' on' : ''), disabled: ctl.busy, onclick: () => setCtl(!ctl.on) }, ctl.on ? '🤖 Rendre la main à l’IA' : '🎮 Prendre le contrôle'),
      ctl.on ? el('div', { class: 'shud-note' }, coarse ? 'Joystick : bouger · attaque automatique · doigt sur la carte : attaque ciblée (+10 %) · 💨 esquive · ✨ ultime'
        : 'ZQSD / flèches : bouger · clic gauche : attaquer (+10 %, maintenu = en continu) · Espace : esquive · E : ultime', h.dodgeIn > 0 ? ` · esquive dans ${h.dodgeIn} s` : '') : '');
  }

  /* ---- zone d'écriture sous le tchat du stream (reliée à la salle du Conseil) ---- */
  const chatBar = el('form', { class: 'shud-chat', autocomplete: 'off' },
    el('input', { type: 'text', maxlength: GD.CHAT.MAX_LEN, placeholder: '🏛️ Écrire dans la salle du Conseil…', 'aria-label': 'Message pour la salle du Conseil' }),
    el('button', { type: 'submit', title: 'Envoyer' }, '➤'));
  let chatBusy = false;
  chatBar.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = chatBar.querySelector('input'), text = inp.value.trim();
    if (!text || chatBusy) return;
    chatBusy = true;
    socket.emit('chat:send', text, (r) => {
      chatBusy = false;
      if (r && r.error) { toast(r.error); return; }
      inp.value = '';
    });
    setTimeout(() => { chatBusy = false; }, 4000); // pas d'accusé (connexion perdue) : on peut réessayer
  });
  chatBar.addEventListener('keydown', (e) => { if (e.key === 'Escape') chatBar.querySelector('input').blur(); });
  // calée juste sous le panneau du tchat dessiné sur le stream (même largeur, suit le redimensionnement)
  function placeChat() {
    const B = window.StreamChatBox, cv = document.getElementById('view');
    if (!me || !cv || (B && !B.on)) { chatBar.remove(); return; }
    if (!chatBar.isConnected) document.body.append(chatBar);
    const r = cv.getBoundingClientRect(), k = r.width / GD.WORLD.W, b = B || { x: 14, y: 130, w: 440, bottom: 130 };
    chatBar.style.left = Math.round(r.left + b.x * k) + 'px';
    chatBar.style.top = Math.round(r.top + (b.bottom + 6) * k) + 'px';
    chatBar.style.width = Math.max(220, Math.round(b.w * k)) + 'px';
  }
  setInterval(placeChat, 120);

  socket.on('state', (s) => { live = s; render(); });
  // le profil (IA) : au chargement, puis de temps en temps (changé depuis la page joueur)
  async function loadMe() { try { me = (await api('/api/me', 'GET')).user; render(true); } catch (e) { me = null; render(); } }
  loadMe();
  setInterval(() => { if (!document.hidden) loadMe(); }, 30e3);
})();
