'use strict';
// Liaison du compte Twitch (!lier CODE)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-twitch-')), 'db.json');
const db = require('../server/db');
const Twitch = require('../server/twitch');

const fakeGame = (feed) => ({ pushFeed: (t) => feed.push(t), joinUser: () => ({}) });
// une ligne IRC telle que Twitch l'envoie (avec ses tags)
const line = (login, text) => `@badge-info=;badges=;color=;display-name=${login};emotes=;first-msg=0;id=x;mod=0;room-id=1;subscriber=0;tmi-sent-ts=1;turbo=0;user-id=1;user-type= :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #hyoneko_ :${text}`;

test('!lier : le code survit à un redémarrage du serveur et lie le compte', () => {
  const u = db.newUser('LieurTwitch', 'h', 'player');
  const code = new Twitch(db, fakeGame([]), () => {}).newCode(u.id);
  assert.match(code, /^\d{6}$/);
  db.saveNow(); db.load(); // redémarrage : la page a gardé le code, le serveur doit le retrouver
  const feed = [], notes = [];
  const tw = new Twitch(db, fakeGame(feed), (id, t) => notes.push(t));
  tw.onLine(line('fan_lieur', `!lier ${code}`));
  const v = db.userById(u.id);
  assert.strictEqual(v.twitchLogin, 'fan_lieur');
  assert.ok(notes.some((t) => t.includes('lié')));
  assert.strictEqual(db.data.twitchCodes[code], undefined, 'code utilisé une seule fois');
});

test('!lier : caractères invisibles ignorés, mauvais code signalé dans le fil', () => {
  const u = db.newUser('LieurDeux', 'h', 'player');
  const feed = [];
  const tw = new Twitch(db, fakeGame(feed), () => {});
  const code = tw.newCode(u.id);
  tw.onLine(line('fan_faux', '!lier 000000'));
  assert.ok(feed.some((t) => /inconnu ou expiré/.test(t)), 'le joueur sait que son code est refusé');
  tw.onLine(line('fan_faux', '!lier 000000'));
  assert.strictEqual(feed.filter((t) => /inconnu/.test(t)).length, 1, 'pas de répétition dans le fil');
  tw.onLine(line('fan_deux', `!lier ${code}͏\u{E0000}`)); // ajoutés par certains clients pour les messages répétés
  assert.strictEqual(db.userById(u.id).twitchLogin, 'fan_deux');
});

test('!lier : un code expiré est refusé ; un nouveau code remplace l’ancien', () => {
  const u = db.newUser('LieurTrois', 'h', 'player');
  const feed = [];
  const tw = new Twitch(db, fakeGame(feed), () => {});
  const old = tw.newCode(u.id), code = tw.newCode(u.id);
  assert.strictEqual(db.data.twitchCodes[old], undefined);
  db.data.twitchCodes[code].expires = Date.now() - 1;
  tw.onLine(line('fan_tard', `!lier ${code}`));
  assert.ok(!db.userById(u.id).twitchLogin);
  assert.ok(feed.some((t) => /expiré/.test(t)));
});
