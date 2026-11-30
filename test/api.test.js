'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function seedVoicemail(h, sid = 'CA1', from = '+12125550123', rec = 'RE' + '1'.repeat(32)) {
  await h.twilio('/twilio/voice', { CallSid: sid, From: from, To: '+15550001111' });
  await h.twilio('/twilio/recording-status', { CallSid: sid, RecordingSid: rec, RecordingUrl: 'x', RecordingStatus: 'completed', RecordingDuration: '9' });
  await h.twilio('/twilio/transcription', { CallSid: sid, RecordingSid: rec, TranscriptionStatus: 'completed', TranscriptionText: 'Pick up milk please' });
  await h.service.idle();
}

test('auth: login required, wrong password rejected, CSRF header enforced', async () => {
  const h = await startTestServer();
  try {
    assert.equal((await h.api('GET', '/api/voicemails')).status, 401);
    const bad = await fetch(`${h.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"nope"}' });
    assert.equal(bad.status, 401);
    assert.equal(await h.login(), 200);
    assert.equal((await h.api('GET', '/api/voicemails')).status, 200);
    const noHeader = await h.api('PUT', '/api/settings', { owner_name: 'x' }, { headers: { 'X-Requested-With': '' } });
    assert.equal(noHeader.status, 403);
  } finally { await h.close(); }
});

test('voicemail inbox: list, search, read, save, trash, share, forward, delete', async () => {
  const h = await startTestServer();
  try {
    await h.login();
    await seedVoicemail(h);
    let r = await h.api('GET', '/api/voicemails');
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.counts.unread, 1);
    const vm = r.body.items[0];
    assert.equal(vm.transcript, 'Pick up milk please');
    assert.equal(vm.from_display, '(212) 555-0123');

    assert.equal((await h.api('GET', '/api/voicemails?q=milk')).body.items.length, 1);
    assert.equal((await h.api('GET', '/api/voicemails?q=bread')).body.items.length, 0);
    assert.equal((await h.api('GET', '/api/voicemails?q=5550123')).body.items.length, 1);

    const audio = await h.api('GET', `/api/voicemails/${vm.id}/audio`);
    assert.equal(audio.status, 200);

    await h.api('PATCH', `/api/voicemails/${vm.id}`, { is_read: true, folder: 'saved', note: 'call back Tuesday' });
    r = await h.api('GET', '/api/voicemails?folder=saved');
    assert.equal(r.body.items[0].note, 'call back Tuesday');
    assert.equal(r.body.counts.unread, 0);

    const share = await h.api('POST', `/api/voicemails/${vm.id}/share`, { days: 3 });
    const page = await fetch(share.body.url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Pick up milk please/);
    const tampered = await fetch(share.body.url.replace(/e=\d+/, 'e=99999999999999'));
    assert.equal(tampered.status, 404);

    const fwd = await h.api('POST', `/api/voicemails/${vm.id}/forward`, { email: 'friend@example.com', note: 'listen to this' });
    assert.equal(fwd.status, 200);
    assert.equal(h.mail.at(-1).to, 'friend@example.com');
    assert.match(h.mail.at(-1).text, /listen to this/);
    assert.doesNotMatch(h.mail.at(-1).text, /Listen: http/, 'private link is not forwarded');

    await h.api('POST', '/api/voicemails/bulk', { ids: [vm.id], action: 'trash' });
    assert.equal((await h.api('GET', '/api/voicemails?folder=trash')).body.items.length, 1);
    assert.equal((await fetch(share.body.url)).status, 404, 'share link dies when trashed');
    const emptied = await h.api('POST', '/api/trash/empty');
    assert.equal(emptied.body.deleted, 1);
  } finally { await h.close(); }
});

test('contacts, groups and import', async () => {
  const h = await startTestServer();
  try {
    await h.login();
    const g = await h.api('POST', '/api/groups', { name: 'Telemarketers', action: 'ditch' });
    assert.equal(g.status, 201);
    const c = await h.api('POST', '/api/contacts', { name: 'Pushy Sales', phones: ['800-555-0100'], group_id: g.body.id });
    assert.equal(c.body.phones[0].phone, '+18005550100');

    const call = await h.twilio('/twilio/voice', { CallSid: 'CX', From: '+18005550100', To: '+15550001111' });
    assert.match(call.text, /not in service/, 'group action applies');

    const csv = 'Name,Phone\nMom,(212) 555-0001\nDad,212-555-0002\nPushy Again,800-555-0100\n';
    const imp = await h.api('POST', '/api/contacts/import', csv, { raw: true, headers: { 'Content-Type': 'text/csv' } });
    assert.deepEqual(imp.body, { found: 3, created: 2, merged: 1 });
    const list = await h.api('GET', '/api/contacts?q=mom');
    assert.equal(list.body.items.length, 1);

    const exp = await h.api('GET', '/api/contacts/export.csv');
    assert.match(exp.body, /"Mom","Mom","\+12125550001"/);

    await h.api('PUT', `/api/contacts/${c.body.id}`, { name: 'Pushy Sales', phones: ['800-555-0100'], group_id: null });
    const call2 = await h.twilio('/twilio/voice', { CallSid: 'CY', From: '+18005550100', To: '+15550001111' });
    assert.match(call2.text, /<Record/);
  } finally { await h.close(); }
});

test('one-tap block from call log, and unblock', async () => {
  const h = await startTestServer();
  try {
    await h.login();
    await seedVoicemail(h, 'CA1', '+13125550000');
    await h.api('POST', '/api/numbers/action', { number: '+13125550000', action: 'ditch' });
    assert.equal((await h.api('GET', '/api/voicemails')).body.items[0].is_spam, 1);
    const call = await h.twilio('/twilio/voice', { CallSid: 'CA2', From: '+13125550000', To: '+15550001111' });
    assert.match(call.text, /not in service/);
    const calls = await h.api('GET', '/api/calls?filter=blocked');
    assert.equal(calls.body.items.length, 1);

    await h.api('POST', '/api/numbers/action', { number: '+13125550000', action: 'clear' });
    assert.equal((await h.api('GET', '/api/rules')).body.items.length, 0);

    // blocking a contact sets the contact's action instead of adding a rule
    const c = await h.api('POST', '/api/contacts', { name: 'Ex', phones: ['+14155550000'] });
    await h.api('POST', '/api/numbers/action', { number: '+14155550000', action: 'block' });
    assert.equal((await h.api('GET', `/api/contacts/${c.body.id}`)).body.action, 'block');
    assert.equal((await h.api('GET', '/api/rules')).body.items.length, 0);
  } finally { await h.close(); }
});

test('greetings: text-to-speech, upload, default, delete clears references', async () => {
  const h = await startTestServer();
  try {
    await h.login();
    const tts = await h.api('POST', '/api/greetings', { name: 'Main', text: 'Hi, this is {owner}.', make_default: true });
    assert.equal(tts.status, 201);
    h.store.updateSettings({ owner_name: 'Ell' });
    let call = await h.twilio('/twilio/voice', { CallSid: 'C1', From: '+12125550123', To: '+15550001111' });
    assert.match(call.text, /Hi, this is Ell\./);

    const form = new FormData();
    form.append('name', 'Vacation');
    form.append('make_default', 'true');
    form.append('audio', new Blob([Buffer.from('RIFF....WAVEfmt ')], { type: 'audio/wav' }), 'vacation.wav');
    const up = await h.api('POST', '/api/greetings/upload', form, { raw: true });
    assert.equal(up.status, 201);
    call = await h.twilio('/twilio/voice', { CallSid: 'C2', From: '+12125550123', To: '+15550001111' });
    assert.match(call.text, /<Play>[^<]*\/media\/greeting\//);

    const bad = new FormData();
    bad.append('audio', new Blob(['x'], { type: 'audio/webm' }), 'x.webm');
    assert.equal((await h.api('POST', '/api/greetings/upload', bad, { raw: true })).status, 400);

    await h.api('DELETE', `/api/greetings/${up.body.id}`);
    assert.equal(h.store.getSettings().default_greeting_id, null);
  } finally { await h.close(); }
});

test('rules import and settings', async () => {
  const h = await startTestServer();
  try {
    await h.login();
    const imp = await h.api('POST', '/api/rules/import?action=block', '+18005550100, warranty\n876*\nnot a number\n', { raw: true, headers: { 'Content-Type': 'text/plain' } });
    assert.equal(imp.body.added, 2);
    const exp = await h.api('GET', '/api/rules/export.txt');
    assert.match(exp.body, /\+1876\*/);

    const s = await h.api('PUT', '/api/settings', { owner_name: 'Ell', owner_numbers: ['(212) 555-7777'], spam_threshold: 50, bogus: 1 });
    assert.equal(s.body.owner_name, 'Ell');
    assert.deepEqual(s.body.owner_numbers, ['+12125557777']);
    assert.equal(s.body.bogus, undefined);
    assert.equal((await h.api('PUT', '/api/settings', { mode: 'weird' })).status, 400);

    assert.equal((await h.api('POST', '/api/settings/pin', { pin: '12' })).status, 400);
    assert.equal((await h.api('POST', '/api/settings/pin', { pin: '2468' })).body.phone_pin_set, true);
    assert.equal((await h.api('GET', '/api/settings')).body.phone_pin_set, true);

    const sum = await h.api('GET', '/api/summary');
    assert.equal(sum.body.setup.pin, true);
    assert.equal(sum.body.setup.ownerNumber, true);
  } finally { await h.close(); }
});
