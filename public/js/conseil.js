/* La salle du Conseil : tchat du site, affiché à deux endroits qui partagent les mêmes messages :
 * - l'onglet 🏛️ (grande vue) ;
 * - un panneau compact dans l'onglet ⚔️ Bataille, pour discuter pendant la partie.
 * Messages reçus par Socket.IO (chat:hist à la connexion, chat:msg, chat:del), envoyés par chat:send (accusé de réception).
 * Pastille de messages non lus sur l'onglet quand aucune des deux vues n'est ouverte ; l'admin peut supprimer un message
 * ou rendre son auteur muet (chat:mod). Le texte est toujours affiché comme du texte (jamais comme du HTML). */
(function () {
  'use strict';
  const GD = window.GameData;
  const { $, el, toast, ask } = window.UI;
  let socket = null, msgs = [], unread = 0, sending = false;
  const me = () => (window.PlayerApp && window.PlayerApp.me()) || null;
  // les vues du tchat : onglet (view) dans lequel elles se trouvent et leurs éléments
  const VIEWS = [
    { view: 'conseil', log: '#chatLog', input: '#chatInput', send: '#chatSend', count: '#chatCount' },
    { view: 'battle', log: '#bChatLog', input: '#bChatInput', send: '#bChatSend', count: null, compact: true }
  ];
  const shown = (V) => { const v = $(`[data-view="${V.view}"]`); return !!v && !v.classList.contains('hidden'); };
  const visible = () => VIEWS.some((V) => shown(V) && $(V.log));
  const isAdminMe = () => { const u = me(); return !!(u && u.role === 'admin'); };

  const TIME = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
  const DAY = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
  const dayKey = (t) => new Date(t).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

  function badge() {
    const b = $('#chatBadge');
    if (!b) return;
    b.textContent = unread > 99 ? '99+' : String(unread);
    b.classList.toggle('hidden', !unread);
  }

  function line(m) {
    // message du jeu (morts de la défense de tour…) : sans auteur
    if (m.sys) return el('div', { class: 'cs-msg sys', 'data-id': m.id }, el('span', { class: 'cs-time tiny muted' }, TIME.format(new Date(m.at))), el('span', { class: 'cs-text' }, m.x),
      isAdminMe() ? el('span', { class: 'cs-mod' }, el('button', { class: 'small', title: 'Supprimer ce message', onclick: () => moderate(m, 'del') }, '🗑️')) : '');
    const u = me(), mine = u && m.uid === u.id;
    const cls = GD.CLASSES[m.c];
    const mod = isAdminMe() && !mine ? el('span', { class: 'cs-mod' },
      el('button', { class: 'small', title: 'Supprimer ce message', onclick: () => moderate(m, 'del') }, '🗑️'),
      m.a ? '' : el('button', { class: 'small', title: `Rendre muet ${GD.CHAT.MUTE_HOURS} h`, onclick: () => moderate(m, 'mute') }, '🔇')) : '';
    return el('div', { class: 'cs-msg' + (m.a ? ' admin' : '') + (mine ? ' mine' : ''), 'data-id': m.id },
      el('span', { class: 'cs-time tiny muted' }, TIME.format(new Date(m.at))),
      el('span', { class: 'cs-who' },
        el('b', { style: cls ? `color:${cls.color}` : '' }, m.a ? '⭐ ' : '', window.PlayerCard ? PlayerCard.link(m.p) : m.p),
        m.t ? el('span', { class: 'tiny ach-title' }, ` « ${m.t} »`) : ''),
      el('span', { class: 'cs-text' }, m.x),
      mod);
  }

  function renderView(V, scroll) {
    const box = $(V.log);
    if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const out = [];
    let day = null;
    for (const m of msgs) {
      const k = dayKey(m.at);
      if (k !== day) { day = k; out.push(el('div', { class: 'cs-day tiny muted' }, DAY.format(new Date(m.at)))); }
      out.push(line(m));
    }
    if (!msgs.length) out.push(el('p', { class: 'muted small', style: `text-align:center;margin:${V.compact ? 16 : 30}px 0` }, 'La salle est silencieuse… Sois le premier à prendre la parole !'));
    box.replaceChildren(...out);
    if (scroll || atBottom) box.scrollTop = box.scrollHeight;
  }
  function render(scroll) { for (const V of VIEWS) renderView(V, scroll); }

  function moderate(m, action) {
    const go = () => socket.emit('chat:mod', { id: m.id, action }, (r) => {
      if (r && r.error) toast(r.error);
      else if (action === 'mute') toast(`🔇 ${m.p} est réduit au silence ${GD.CHAT.MUTE_HOURS} h.`);
    });
    if (action === 'mute') ask(`Rendre ${m.p} muet dans la salle du Conseil pendant ${GD.CHAT.MUTE_HOURS} h ?`, { title: 'Modération', ok: 'Rendre muet', danger: true }).then((ok) => ok && go());
    else go();
  }

  function send(V) {
    const inp = $(V.input);
    const text = inp.value.trim();
    if (!text || sending || !socket) return;
    sending = true;
    socket.emit('chat:send', text, (r) => {
      sending = false;
      if (r && r.error) { toast(r.error); return; }
      inp.value = ''; counter(V);
      inp.focus();
    });
    setTimeout(() => { sending = false; }, 4000); // pas d'accusé (connexion perdue) : on peut réessayer
  }

  function counter(V) {
    const inp = $(V.input), c = V.count && $(V.count);
    if (inp && c) { const n = [...inp.value].length; c.textContent = `${n} / ${GD.CHAT.MAX_LEN}`; c.classList.toggle('warn', n > GD.CHAT.MAX_LEN - 20); }
  }

  function init() {
    for (const V of VIEWS) {
      const inp = $(V.input);
      if (!inp || inp.dataset.ready) continue;
      inp.dataset.ready = '1';
      inp.setAttribute('maxlength', GD.CHAT.MAX_LEN);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(V); } });
      inp.addEventListener('input', () => counter(V));
      $(V.send).addEventListener('click', () => send(V));
      counter(V);
    }
  }

  // appelé par player.js quand la connexion Socket.IO est créée
  function attach(s) {
    socket = s;
    init();
    socket.on('chat:hist', (list) => { msgs = Array.isArray(list) ? list : []; render(true); });
    socket.on('chat:msg', (m) => {
      msgs.push(m);
      if (msgs.length > GD.CHAT.KEEP) msgs.splice(0, msgs.length - GD.CHAT.KEEP);
      const u = me();
      if (!visible() && !(u && m.uid === u.id)) { unread++; badge(); if (window.GameAudio) window.GameAudio.sfx('toggle'); }
      render(u && m.uid === u.id);
    });
    socket.on('chat:del', (id) => { msgs = msgs.filter((m) => m.id !== id); render(); });
  }

  // un onglet qui contient le tchat est ouvert : messages lus, défilement en bas (focus seulement dans l'onglet du Conseil)
  function opened(tab) {
    init();
    unread = 0; badge();
    render(true);
    const inp = $('#chatInput');
    if (tab !== 'battle' && inp && window.matchMedia('(pointer: fine)').matches) inp.focus();
  }

  window.Conseil = { attach, opened };
})();
