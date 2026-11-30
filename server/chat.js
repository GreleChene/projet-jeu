/* La salle du Conseil : tchat du site pour les joueurs connectés.
 * - messages courts (texte brut, CHAT.MAX_LEN caractères), débit limité (seau à jetons de l'anti-triche) ;
 * - les CHAT.KEEP derniers messages sont gardés dans la base (db.data.chat) et envoyés à l'arrivée ;
 * - l'admin peut supprimer un message et rendre un joueur muet (CHAT.MUTE_HOURS heures) ; un joueur banni ne peut pas écrire.
 * Message : { id, uid, p (pseudo), c (classe), t (titre), a (admin), x (texte), at (date en ms) }. */
'use strict';
const crypto = require('crypto');
const GD = require('../shared/constants');
const { CHAT } = GD;

class ChatError extends Error {}

// nettoie le texte : caractères de contrôle et invisibles retirés, espaces regroupés, longueur bornée
function clean(text) {
  let t = String(text == null ? '' : text).normalize('NFC');
  t = t.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...t].slice(0, CHAT.MAX_LEN).join('');
}

function createChat({ db, AC, isAdmin, titleOf, onPost }) {
  const list = () => (db.data.chat ||= []);
  const pub = (m) => ({ ...m });

  function history() { return list().slice(-CHAT.KEEP).map(pub); }

  function mutedUntil(u) { return u.chatMute && u.chatMute > Date.now() ? u.chatMute : 0; }

  function post(u, text, now = Date.now()) {
    if (!u || u.banned) throw new ChatError('Ton compte ne peut pas écrire dans la salle du Conseil.');
    const until = mutedUntil(u);
    if (until) throw new ChatError(`Tu es réduit au silence jusqu’au ${new Date(until).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.`);
    const x = clean(text);
    if (!x) throw new ChatError('Message vide.');
    const L = list();
    // pas deux fois le même message de suite en moins de 10 s
    const prev = [...L].reverse().find((m) => m.uid === u.id);
    if (prev && prev.x === x && now - prev.at < 10e3) throw new ChatError('Tu viens d’envoyer ce message.');
    if (!AC.allow('chat:' + u.id, CHAT.RATE, CHAT.BURST, now)) throw new ChatError('Doucement ! Attends un peu avant d’écrire à nouveau.');
    const m = { id: crypto.randomBytes(6).toString('hex'), uid: u.id, p: u.pseudo, c: u.cls, t: titleOf(u) || null, a: isAdmin(u), x, at: now };
    L.push(m);
    if (L.length > CHAT.KEEP) L.splice(0, L.length - CHAT.KEEP);
    db.markDirty();
    if (onPost) onPost(u, m);
    return pub(m);
  }

  // message du jeu (sans auteur) : morts de la défense de tour… ; ne compte pas pour les succès
  function system(text, now = Date.now()) {
    const L = list();
    const m = { id: crypto.randomBytes(6).toString('hex'), sys: true, p: '', x: clean(text), at: now };
    L.push(m);
    if (L.length > CHAT.KEEP) L.splice(0, L.length - CHAT.KEEP);
    db.markDirty();
    return pub(m);
  }

  // modération (admin) : supprime un message ; renvoie true s'il existait
  function remove(id) {
    const L = list(), i = L.findIndex((m) => m.id === id);
    if (i < 0) return false;
    L.splice(i, 1);
    db.markDirty();
    return true;
  }

  // modération (admin) : rend muet (ou rend la parole avec hours = 0) l'auteur d'un message
  function mute(id, hours = CHAT.MUTE_HOURS) {
    const m = list().find((x) => x.id === id);
    const u = m && db.userById(m.uid);
    if (!u || isAdmin(u)) return null;
    u.chatMute = hours > 0 ? Date.now() + hours * 3600e3 : 0;
    db.markDirty();
    return u;
  }

  return { history, post, system, remove, mute, mutedUntil, clean };
}

module.exports = { createChat, ChatError, clean };
