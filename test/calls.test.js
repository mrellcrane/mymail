'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer, actionOf, redirectOf } = require('./helpers');
const { hashSecret } = require('../src/auth');

const CALLER = '+12125550123';

async function leaveVoicemail(h, { sid = 'CA1', from = CALLER, duration = '12', rec = 'RE' + '1'.repeat(32), extra = {} } = {}) {
  const r = await h.twilio('/twilio/voice', { CallSid: sid, From: from, To: '+15550001111', ...extra });
  await h.twilio('/twilio/recording-status', { CallSid: sid, RecordingSid: rec, RecordingUrl: `https://api.twilio.com/x/${rec}`, RecordingStatus: 'completed', RecordingDuration: duration });
  await h.service.idle();
  return r;
}

test('rejects unsigned Twilio requests', async () => {
  const h = await startTestServer();
  try {
    const res = await fetch(`${h.base}/twilio/voice`, { method: 'POST', body: new URLSearchParams({ CallSid: 'CA1', From: CALLER }) });
    assert.equal(res.status, 403);
  } finally { await h.close(); }
});

test('unknown caller gets the greeting and can leave a voicemail; email includes transcript and audio', async () => {
  const h = await startTestServer({ settings: { owner_name: 'Ell', notify_email: 'me@example.com', transcription: 'twilio' } });
  try {
    const r = await leaveVoicemail(h);
    assert.match(r.text, /<Gather[^>]*numDigits="1"/);
    assert.match(r.text, /you&apos;ve reached Ell/);
    assert.match(r.text, /<Record[^>]*transcribe="true"/);
    assert.equal(actionOf(r.text, 'Record'), '/twilio/recorded');

    const vm = h.store.get('SELECT * FROM voicemails');
    assert.equal(vm.from_number, CALLER);
    assert.equal(vm.ready, 1);
    assert.equal(vm.transcript_status, 'pending');
    assert.equal(h.mail.length, 0, 'waits for the transcript before emailing');
    assert.ok(fs.existsSync(path.join(h.config.dataDir, 'voicemails', vm.audio_file)));

    await h.twilio('/twilio/transcription', { CallSid: 'CA1', RecordingSid: vm.recording_sid, TranscriptionStatus: 'completed', TranscriptionText: 'Hey it is Sam, call me back.' });
    await h.service.idle();
    assert.equal(h.mail.length, 1);
    assert.match(h.mail[0].subject, /Voicemail from \(212\) 555-0123/);
    assert.match(h.mail[0].text, /call me back/);
    assert.equal(h.mail[0].attachments.length, 1);
    assert.deepEqual(h.fake.deleted, [vm.recording_sid], 'deleted from Twilio after saving');

    // duplicate transcript callback does not double-notify
    await h.twilio('/twilio/transcription', { CallSid: 'CA1', RecordingSid: vm.recording_sid, TranscriptionStatus: 'completed', TranscriptionText: 'again' });
    await h.service.idle();
    assert.equal(h.mail.length, 1);

    await h.twilio('/twilio/status', { CallSid: 'CA1', CallStatus: 'completed' });
    await h.service.idle();
    assert.equal(h.store.getCallBySid('CA1').disposition, 'voicemail');
  } finally { await h.close(); }
});

test('transcript arriving before the recording callback still works', async () => {
  const h = await startTestServer({ settings: { notify_email: 'me@example.com' } });
  try {
    const rec = 'RE' + '2'.repeat(32);
    await h.twilio('/twilio/voice', { CallSid: 'CA2', From: CALLER, To: '+15550001111' });
    await h.twilio('/twilio/transcription', { CallSid: 'CA2', RecordingSid: rec, TranscriptionStatus: 'completed', TranscriptionText: 'early bird' });
    await h.service.idle();
    assert.equal(h.mail.length, 0);
    await h.twilio('/twilio/recording-status', { CallSid: 'CA2', RecordingSid: rec, RecordingUrl: 'x', RecordingStatus: 'completed', RecordingDuration: '5' });
    await h.service.idle();
    const vm = h.store.get('SELECT * FROM voicemails');
    assert.equal(vm.transcript, 'early bird');
    assert.equal(vm.from_number, CALLER);
    assert.equal(h.mail.length, 1);
  } finally { await h.close(); }
});

test('whisper transcription path', async () => {
  const transcriber = { configured: true, async transcribe() { return 'whispered words'; } };
  const h = await startTestServer({ settings: { transcription: 'whisper', notify_ntfy_url: '' , notify_email: 'me@example.com' }, transcriber });
  try {
    const r = await leaveVoicemail(h);
    assert.doesNotMatch(r.text, /transcribe=/);
    const vm = h.store.get('SELECT * FROM voicemails');
    assert.equal(vm.transcript, 'whispered words');
    assert.equal(h.mail.length, 1);
  } finally { await h.close(); }
});

test('hang-ups with no message become missed calls, short recordings are discarded', async () => {
  const h = await startTestServer({ settings: { auto_reply_enabled: true, auto_reply_scope: 'missed', auto_reply_contacts_only: false } });
  try {
    await leaveVoicemail(h, { duration: '1' });
    await h.twilio('/twilio/status', { CallSid: 'CA1', CallStatus: 'completed' });
    await h.service.idle();
    assert.equal(h.store.get('SELECT COUNT(*) n FROM voicemails').n, 0);
    assert.equal(h.store.getCallBySid('CA1').disposition, 'missed');
    assert.equal(h.fake.sms.length, 1);
    assert.equal(h.fake.sms[0].to, CALLER);
  } finally { await h.close(); }
});

test('contacts: smart greeting, personal greeting, group auto-reply with cooldown', async () => {
  const h = await startTestServer({ settings: { auto_reply_enabled: true, smart_greeting: true } });
  try {
    const g = h.store.createGreeting({ name: 'family', type: 'tts', text: 'Hey {caller}, {owner} will call you back!' });
    const fam = h.store.saveGroup({ name: 'Family', greeting_id: g.id, auto_reply: 'Love you, will call back soon {caller}' });
    h.store.updateSettings({ owner_name: 'Ell' });
    h.store.saveContact({ name: 'Sam Lee', phones: [CALLER], group_id: fam.id });

    const r = await leaveVoicemail(h);
    assert.match(r.text, /Hey Sam, Ell will call you back!/);
    assert.doesNotMatch(r.text, /Hi Sam\./, 'no double greeting when template already uses the name');
    await h.twilio('/twilio/status', { CallSid: 'CA1', CallStatus: 'completed' });
    await h.service.idle();
    assert.deepEqual(h.fake.sms, [{ to: CALLER, body: 'Love you, will call back soon Sam' }]);

    // second call within the cooldown: no second text
    await leaveVoicemail(h, { sid: 'CA9', rec: 'RE' + '9'.repeat(32) });
    await h.twilio('/twilio/status', { CallSid: 'CA9', CallStatus: 'completed' });
    await h.service.idle();
    assert.equal(h.fake.sms.length, 1);

    // a contact without a custom greeting hears "Hi Sam." before the default
    h.store.saveContact({ name: 'Jo Park', phones: ['+12125550999'] });
    const r2 = await h.twilio('/twilio/voice', { CallSid: 'CA3', From: '+12125550999', To: '+15550001111' });
    assert.match(r2.text, /Hi Jo\./);
  } finally { await h.close(); }
});

test('blocking: rule block, ditch with SIT tones, spam CNAM lookup, failed challenge', async () => {
  const h = await startTestServer({ settings: { cnam_lookup: true, notify_blocked_calls: true, notify_ntfy_url: '' } });
  try {
    h.store.addRule({ pattern: '+18005550100', action: 'block' });
    h.store.addRule({ pattern: '876', match_type: 'prefix', action: 'ditch' });

    const blocked = await h.twilio('/twilio/voice', { CallSid: 'CB1', From: '+18005550100', To: '+15550001111' });
    assert.match(blocked.text, /<Reject reason="busy"\/>/);
    assert.equal(h.store.getCallBySid('CB1').disposition, 'blocked');

    const ditched = await h.twilio('/twilio/voice', { CallSid: 'CB2', From: '+18765551234', To: '+15550001111' });
    assert.match(ditched.text, /\/media\/sit\.wav/);
    assert.match(ditched.text, /not in service/);
    const wav = await fetch(`${h.base}/media/sit.wav`);
    assert.equal(wav.headers.get('content-type'), 'audio/wav');

    // fake lookup returns "SCAM LIKELY"
    const scam = await h.twilio('/twilio/voice', { CallSid: 'CB3', From: '+13125550000', To: '+15550001111' });
    assert.match(scam.text, /not in service/);
    const c = h.store.getCallBySid('CB3');
    assert.equal(c.is_spam, 1);
    assert.match(c.reason, /SCAM LIKELY/);
    assert.equal(h.store.listRules().find((r) => r.pattern === '+1876').hits, 1);
  } finally { await h.close(); }
});

test('press-a-key challenge for unknown callers', async () => {
  const h = await startTestServer({ settings: { screen_unknown: true } });
  try {
    const r = await h.twilio('/twilio/voice', { CallSid: 'CC1', From: CALLER, To: '+15550001111' });
    const digit = /please press (\d) now/.exec(r.text)[1];
    const action = actionOf(r.text, 'Gather');
    const wrong = await h.twilio(action, { CallSid: 'CC1', Digits: digit === '1' ? '2' : '1' });
    assert.match(wrong.text, /<Hangup\/>/);
    assert.equal(h.store.getCallBySid('CC1').disposition, 'blocked');

    const r2 = await h.twilio('/twilio/voice', { CallSid: 'CC2', From: CALLER, To: '+15550001111' });
    const d2 = /please press (\d) now/.exec(r2.text)[1];
    const ok = await h.twilio(actionOf(r2.text, 'Gather'), { CallSid: 'CC2', Digits: d2 });
    assert.match(ok.text, /<Record/);

    // tampered digit in the URL is rejected
    const bad = await h.twilio('/twilio/challenge?d=5&s=forged', { CallSid: 'CC2', Digits: '5' });
    assert.match(bad.text, /<Hangup\/>/);
  } finally { await h.close(); }
});

test('ring-first mode with call screening', async () => {
  const h = await startTestServer({ settings: { mode: 'ring_first', ring_number: '+12125559999', ring_screen: true } });
  try {
    const r = await h.twilio('/twilio/voice', { CallSid: 'CR1', From: CALLER, To: '+15550001111' });
    assert.match(r.text, /<Dial[^>]*callerId="\+12125550123"/);
    assert.match(r.text, /<Number url="[^"]*\/twilio\/screen\?c=CR1">\+12125559999<\/Number>/);

    // your cell's carrier voicemail picks up: no "1" pressed, so the caller still reaches MyMail voicemail
    const unanswered = await h.twilio('/twilio/dial-status', { CallSid: 'CR1', DialCallStatus: 'completed' });
    assert.match(unanswered.text, /<Record/);

    const r2 = await h.twilio('/twilio/voice', { CallSid: 'CR2', From: CALLER, To: '+15550001111' });
    assert.ok(r2.text.includes('Dial'));
    const screen = await h.twilio('/twilio/screen?c=CR2', { CallSid: 'CHILD', ParentCallSid: 'CR2' });
    assert.match(screen.text, /Press 1 to answer/);
    const accept = await h.twilio('/twilio/screen-accept?c=CR2', { CallSid: 'CHILD', Digits: '1' });
    assert.equal(accept.text, '<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
    const done = await h.twilio('/twilio/dial-status', { CallSid: 'CR2', DialCallStatus: 'completed' });
    assert.match(done.text, /<Hangup\/>/);
    assert.equal(h.store.getCallBySid('CR2').disposition, 'answered');

    // DND sends everyone straight to voicemail
    h.store.updateSettings({ dnd: true });
    const r3 = await h.twilio('/twilio/voice', { CallSid: 'CR3', From: CALLER, To: '+15550001111' });
    assert.doesNotMatch(r3.text, /<Dial/);
  } finally { await h.close(); }
});

test('phone access: PIN, listen, save, delete, record greeting', async () => {
  const h = await startTestServer({ settings: { owner_numbers: ['+12125557777'] } });
  try {
    await leaveVoicemail(h, { sid: 'CA1', rec: 'RE' + 'a'.repeat(32) });
    await leaveVoicemail(h, { sid: 'CA2', rec: 'RE' + 'b'.repeat(32), from: '+13105550000' });
    h.store.setInternal('phone_pin_hash', hashSecret('2468'));

    const r = await h.twilio('/twilio/voice', { CallSid: 'OWN', From: '+12125557777', To: '+15550001111' });
    assert.equal(redirectOf(r.text), '/twilio/pa/login');
    const login = await h.twilio('/twilio/pa/login', { CallSid: 'OWN' });
    const bad = await h.twilio(actionOf(login.text, 'Gather'), { CallSid: 'OWN', Digits: '0000' });
    assert.match(bad.text, /not correct/);
    const good = await h.twilio(actionOf(login.text, 'Gather'), { CallSid: 'OWN', Digits: '2468' });
    const menuPath = redirectOf(good.text);
    assert.match(menuPath, /^\/twilio\/pa\/menu\?t=/);

    // token from another call does not work
    const stolen = await h.twilio(menuPath, { CallSid: 'OTHER' });
    assert.match(stolen.text, /<Hangup\/>/);

    const menu = await h.twilio(menuPath, { CallSid: 'OWN' });
    assert.match(menu.text, /You have 2 new messages and 0 saved messages/);
    const choice = await h.twilio(actionOf(menu.text, 'Gather'), { CallSid: 'OWN', Digits: '1' });
    const play = await h.twilio(redirectOf(choice.text), { CallSid: 'OWN' });
    assert.match(play.text, /Message 1 of 2\. From 2 1 2, 5 5 5, 0 1 2 3/);
    assert.match(play.text, /\/media\/vm\/1\?s=/);

    // the signed audio URL is fetchable without a session
    const audioUrl = /<Play>([^<]+)<\/Play>/.exec(play.text)[1].replace(/&amp;/g, '&');
    assert.equal((await fetch(audioUrl)).status, 200);
    assert.equal((await fetch(audioUrl.replace(/s=[^&]+/, 's=bogus'))).status, 403);

    const saved = await h.twilio(actionOf(play.text, 'Gather'), { CallSid: 'OWN', Digits: '2' });
    assert.match(saved.text, /Message saved/);
    const play2 = await h.twilio(redirectOf(saved.text), { CallSid: 'OWN' });
    assert.match(play2.text, /Message 1 of 1\. From 3 1 0/);
    const del = await h.twilio(actionOf(play2.text, 'Gather'), { CallSid: 'OWN', Digits: '3' });
    assert.match(del.text, /Message deleted/);
    const end = await h.twilio(redirectOf(del.text), { CallSid: 'OWN' });
    assert.match(end.text, /End of messages/);
    assert.equal(h.store.getVoicemail(1).folder, 'saved');
    assert.equal(h.store.getVoicemail(2).folder, 'trash');

    // record a greeting by phone
    const t = new URL(h.base + menuPath).searchParams.get('t');
    const rg = await h.twilio(`/twilio/pa/greeting?t=${t}`, { CallSid: 'OWN' });
    const review = await h.twilio(actionOf(rg.text, 'Record'), { CallSid: 'OWN', RecordingSid: 'RE' + 'c'.repeat(32), RecordingUrl: 'https://api.twilio.com/rec', RecordingDuration: '4' });
    const confirm = await h.twilio(actionOf(review.text, 'Gather'), { CallSid: 'OWN', Digits: '1' });
    assert.match(confirm.text, /greeting has been saved/);
    const g = h.store.listGreetings()[0];
    assert.equal(g.type, 'audio');
    assert.equal(h.store.getSettings().default_greeting_id, g.id);

    // callers now hear it via a signed URL
    const caller = await h.twilio('/twilio/voice', { CallSid: 'CA5', From: CALLER, To: '+15550001111' });
    const greetUrl = /<Play>([^<]+)<\/Play>/.exec(caller.text)[1].replace(/&amp;/g, '&');
    assert.equal((await fetch(greetUrl)).status, 200);

    // * during the greeting goes to PIN login
    const star = await h.twilio('/twilio/greeting-key', { CallSid: 'CA5', Digits: '*' });
    assert.equal(redirectOf(star.text), '/twilio/pa/login');
  } finally { await h.close(); }
});

test('sweep notifies without a transcript after the wait and empties old trash', async () => {
  const h = await startTestServer({ env: { TRANSCRIPT_WAIT_MS: '1000' }, settings: { notify_email: 'me@example.com', trash_retention_days: 1 } });
  try {
    await leaveVoicemail(h);
    assert.equal(h.mail.length, 0);
    await h.service.sweep(Date.now() + 5000);
    assert.equal(h.mail.length, 1);
    assert.match(h.mail[0].text, /no transcription/);

    h.store.updateVoicemail(1, { folder: 'trash', trashed_at: new Date(Date.now() - 2 * 864e5).toISOString() });
    await h.service.sweep();
    assert.equal(h.store.get('SELECT COUNT(*) n FROM voicemails').n, 0);
  } finally { await h.close(); }
});

test('inbound texts are forwarded to your cell', async () => {
  const h = await startTestServer({ settings: { owner_numbers: ['+12125557777'] } });
  try {
    const r = await h.twilio('/twilio/sms', { From: CALLER, Body: 'are you there?' });
    assert.equal(r.status, 200);
    await h.service.idle();
    assert.equal(h.fake.sms[0].to, '+12125557777');
    assert.match(h.fake.sms[0].body, /are you there\?/);
  } finally { await h.close(); }
});
