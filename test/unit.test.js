'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone, formatPhone, isAnonymous, isInvalidNanp, sameNpaNxx, speakPhone } = require('../src/phone');
const { screenCall, matchRule, parseAddOns, spamScore } = require('../src/screening');
const { chooseGreeting, isBusinessHours, isAway, renderTemplate } = require('../src/greetings');
const { contactsFromCsv, contactsFromVcard, rulesFromText, parseCsv } = require('../src/importers');
const { computeSignature, validSignature } = require('../src/twilio');
const { sitToneWav } = require('../src/sit');
const { DEFAULT_SETTINGS, Store } = require('../src/db');
const { response, el } = require('../src/twiml');

const S = (o = {}) => ({ ...structuredClone(DEFAULT_SETTINGS), ...o });

test('phone normalization', () => {
  assert.equal(normalizePhone('(555) 123-4567'), '+15551234567');
  assert.equal(normalizePhone('1-555-123-4567'), '+15551234567');
  assert.equal(normalizePhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('011 44 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('anonymous'), '');
  assert.equal(normalizePhone(''), '');
  assert.equal(formatPhone('+15551234567'), '(555) 123-4567');
  assert.equal(speakPhone('+15551234567'), '5 5 5, 1 2 3, 4 5 6 7');
  assert.ok(isAnonymous('Restricted'));
  assert.ok(isAnonymous('+266696687'));
  assert.ok(!isAnonymous('+15551234567'));
  assert.ok(isInvalidNanp('+10551234567'));
  assert.ok(isInvalidNanp('+15550234567'));
  assert.ok(!isInvalidNanp('+12125551234'));
  assert.ok(sameNpaNxx('+12125551234', '+12125559999'));
  assert.ok(!sameNpaNxx('+12125551234', '+12125551234'));
});

test('rule matching prefers exact, then longest prefix', () => {
  const rules = [
    { id: 1, pattern: '+1876', match_type: 'prefix', action: 'ditch' },
    { id: 2, pattern: '+18765', match_type: 'prefix', action: 'block' },
    { id: 3, pattern: '+18765550000', match_type: 'exact', action: 'allow' },
  ];
  assert.equal(matchRule(rules, '+18765550000').id, 3);
  assert.equal(matchRule(rules, '+18765551111').id, 2);
  assert.equal(matchRule(rules, '+18761111111').id, 1);
  assert.equal(matchRule(rules, '+12125551111'), null);
});

test('screening: contacts are trusted, blocked contacts are not', () => {
  const base = { rules: [], settings: S() };
  assert.equal(screenCall({ ...base, from: '+12125550001', contact: { id: 1 } }).action, 'allow');
  assert.equal(screenCall({ ...base, from: '+12125550001', contact: { id: 1, action: 'ditch' } }).action, 'ditch');
  assert.equal(screenCall({ ...base, from: '+12125550001', contact: { id: 1 }, group: { name: 'Work', action: 'voicemail' } }).action, 'voicemail');
  // contacts skip spam heuristics even with a spammy-looking signal
  assert.equal(screenCall({ ...base, from: '+12125550001', contact: { id: 1 }, callerName: 'SCAM LIKELY' }).action, 'allow');
});

test('screening: rules, anonymous, spam heuristics, challenge', () => {
  const settings = S({ spam_action: 'ditch', anonymous_action: 'challenge' });
  const rules = [{ id: 9, pattern: '+18005550100', match_type: 'exact', action: 'block' }];
  assert.equal(screenCall({ from: '+18005550100', rules, settings }).action, 'block');
  assert.equal(screenCall({ from: 'anonymous', rules, settings }).action, 'challenge');

  const spam = screenCall({ from: '+12125550001', rules: [], settings, callerName: 'Scam Likely' });
  assert.equal(spam.action, 'ditch');
  assert.ok(spam.isSpam);

  const addOn = JSON.stringify({ status: 'successful', results: { nomorobo_spamscore: { status: 'successful', result: { status: 'success', score: 1 } } } });
  assert.equal(screenCall({ from: '+12125550001', rules: [], settings, addOns: addOn }).action, 'ditch');

  // neighbor spoof + failed STIR/SHAKEN crosses the threshold
  const neighbor = screenCall({ from: '+12125550001', rules: [], settings, ownNumbers: ['+12125559999'], stirVerstat: 'TN-Validation-Failed-B' });
  assert.equal(neighbor.action, 'ditch');
  assert.match(neighbor.reason, /neighbor spoofing/);

  // neighbor spoof alone is not enough
  assert.equal(screenCall({ from: '+12125550001', rules: [], settings, ownNumbers: ['+12125559999'] }).action, 'allow');

  assert.equal(screenCall({ from: '+12125550001', rules: [], settings: S({ screen_unknown: true }) }).action, 'challenge');
  assert.equal(screenCall({ from: '+12125550001', rules: [], settings: S({ spam_action: 'voicemail' }), callerName: 'SPAM?' }).action, 'voicemail');
});

test('spam score details', () => {
  const r = spamScore({ from: '+18885550000', settings: S(), silentCalls: 3 });
  assert.equal(r.score, 40);
  assert.deepEqual(parseAddOns('not json'), { spam: false, details: [] });
});

test('greeting priority: away > contact > group > after hours > default', () => {
  const greetings = { 1: { id: 1, name: 'default' }, 2: { id: 2, name: 'group' }, 3: { id: 3, name: 'contact' }, 4: { id: 4, name: 'away' }, 5: { id: 5, name: 'night' } };
  const getGreeting = (id) => greetings[id] || null;
  const settings = S({ default_greeting_id: 1, after_hours_greeting_id: 5, away_greeting_id: 4, timezone: 'America/New_York' });
  const noon = new Date('2026-12-01T17:00:00Z'); // Tue 12:00 in New York
  const night = new Date('2026-12-02T03:00:00Z'); // Tue 22:00 in New York

  assert.equal(chooseGreeting({ settings, getGreeting, now: noon }).greeting.id, 1);
  assert.equal(chooseGreeting({ group: { greeting_id: 2 }, settings, getGreeting, now: noon }).greeting.id, 2);
  assert.equal(chooseGreeting({ contact: { greeting_id: 3 }, group: { greeting_id: 2 }, settings, getGreeting, now: noon }).greeting.id, 3);
  assert.equal(chooseGreeting({ settings: { ...settings, business_hours_enabled: true }, getGreeting, now: night }).greeting.id, 5);
  assert.equal(chooseGreeting({ settings: { ...settings, business_hours_enabled: true }, getGreeting, now: noon }).greeting.id, 1);
  assert.equal(chooseGreeting({ contact: { greeting_id: 3 }, settings: { ...settings, away_enabled: true }, getGreeting, now: noon }).greeting.id, 4);
  assert.equal(chooseGreeting({ settings: S(), getGreeting, now: noon }).source, 'builtin');
  // missing greeting falls through
  assert.equal(chooseGreeting({ contact: { greeting_id: 99 }, settings, getGreeting, now: noon }).greeting.id, 1);
});

test('business hours and away', () => {
  const s = S({ timezone: 'America/Los_Angeles' });
  assert.ok(isBusinessHours(s, new Date('2026-12-01T18:00:00Z'))); // Tue 10:00 PT
  assert.ok(!isBusinessHours(s, new Date('2026-12-05T18:00:00Z'))); // Sat
  assert.ok(isAway(S({ away_enabled: true })));
  assert.ok(!isAway(S({ away_enabled: true, away_until: '2020-01-01T00:00:00Z' })));
  assert.equal(renderTemplate('Hey {caller}, this is {owner}.', { callerFirstName: 'Sam', ownerName: 'Ell' }), 'Hey Sam, this is Ell.');
});

test('contact importers', () => {
  const google = 'First Name,Middle Name,Last Name,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value\nSam,,Lee,sam@x.com,Mobile,+1 212-555-0101 ::: (212) 555-0102\nNo,,Phone,,,\n';
  const c = contactsFromCsv(google);
  assert.equal(c.length, 1);
  assert.equal(c[0].name, 'Sam Lee');
  assert.deepEqual(c[0].phones, ['+12125550101', '+12125550102']);
  assert.equal(c[0].email, 'sam@x.com');

  const plain = contactsFromCsv('Mom,555-222-3333\n"Smith, Bob",5552224444\n');
  assert.deepEqual(plain.map((x) => x.name), ['Mom', 'Smith, Bob']);

  const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nTEL;type=CELL:(212) 555-0199\r\nitem1.TEL:+1 212 555 0198\r\nEMAIL:jane@x.com\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Nobody\r\nEND:VCARD\r\n';
  const v = contactsFromVcard(vcf);
  assert.equal(v.length, 1);
  assert.equal(v[0].first_name, 'Jane');
  assert.deepEqual(v[0].phones, ['+12125550199', '+12125550198']);

  assert.deepEqual(parseCsv('a,"b ""c""",d'), [['a', 'b "c"', 'd']]);
});

test('block list import format', () => {
  const r = rulesFromText('# header\n+18005550100, warranty\n876*\n\n2125550000\n', 'ditch');
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], { pattern: '+18005550100', match_type: 'exact', action: 'ditch', label: 'warranty', source: 'import' });
  assert.equal(r[1].match_type, 'prefix');
});

test('store normalizes rules', () => {
  const store = new Store(':memory:');
  assert.equal(store.addRule({ pattern: '876', match_type: 'prefix', action: 'ditch' }).pattern, '+1876');
  assert.equal(store.addRule({ pattern: '(800) 555-0100', action: 'block' }).pattern, '+18005550100');
  assert.throws(() => store.addRule({ pattern: 'abc', action: 'block' }));
  assert.throws(() => store.updateSettings({ mode: 'nope' }));
  assert.deepEqual(store.updateSettings({ owner_numbers: ['212 555 0000', 'x'] }).owner_numbers, ['+12125550000']);
  store.close();
});

test('twilio signature matches the documented example', () => {
  // Reference vector from Twilio's own SDK test suite.
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675309', Digits: '1234', From: '+14158675309', To: '+18005551212' };
  assert.equal(computeSignature('12345', url, params), 'RSOYDt4T1cUTdK1PDd93/VVr8B8=');
  assert.ok(validSignature('12345', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, params));
  assert.ok(!validSignature('12345', 'nope', url, params));
});

test('SIT tone wav is valid PCM', () => {
  const wav = sitToneWav();
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 8000);
  assert.ok(wav.length > 44 + 8000 * 2 * 0.9);
});

test('twiml escaping', () => {
  assert.equal(response(el('Say', { voice: 'a"b' }, 'Tom & <Jerry>')),
    '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="a&quot;b">Tom &amp; &lt;Jerry&gt;</Say></Response>');
});
