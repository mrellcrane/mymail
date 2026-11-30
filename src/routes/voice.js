'use strict';
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { el, response } = require('../twiml');
const { validSignature } = require('../twilio');
const { normalizePhone, speakPhone, isAnonymous } = require('../phone');
const { screenCall } = require('../screening');
const { chooseGreeting, renderTemplate, builtinGreetingText } = require('../greetings');
const { verifySecret } = require('../auth');
const { sitToneWav } = require('../sit');

const DISPOSITION_FOR = { allow: 'incoming', voicemail: 'incoming', challenge: 'challenged', block: 'blocked', ditch: 'ditched' };

function createVoiceRouter({ config, store, twilio, auth, service, log = console }) {
  const router = express.Router();
  router.use(express.urlencoded({ extended: false }));

  const url = (p) => `${config.publicBaseUrl}${p}`;
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)).toString();

  // Every Twilio request must carry a valid signature.
  router.use((req, res, next) => {
    if (!config.twilio.validateSignatures) return next();
    const ok = validSignature(config.twilio.authToken, req.get('X-Twilio-Signature'), url(req.originalUrl), req.body || {});
    if (!ok) {
      log.warn('[twilio] rejected request with bad signature for', req.originalUrl,
        '(check PUBLIC_BASE_URL matches the URL configured in Twilio)');
      return res.status(403).send('invalid signature');
    }
    next();
  });

  const twiml = (res, xml) => res.type('text/xml').send(xml);
  const say = (s, text) => el('Say', { voice: s.tts_voice }, text);

  function context(call) {
    const contact = call?.contact_id ? store.getContact(call.contact_id) : null;
    const group = contact?.group_id ? store.getGroup(contact.group_id) : null;
    return { contact, group };
  }

  function recordVerb(s) {
    return el('Record', {
      maxLength: s.max_message_seconds,
      playBeep: 'true',
      timeout: 6,
      finishOnKey: '#',
      trim: 'trim-silence',
      action: url('/twilio/recorded'),
      recordingStatusCallback: url('/twilio/recording-status'),
      recordingStatusCallbackEvent: 'completed',
      recordingStatusCallbackMethod: 'POST',
      transcribe: s.transcription === 'twilio' ? 'true' : undefined,
      transcribeCallback: s.transcription === 'twilio' ? url('/twilio/transcription') : undefined,
    });
  }

  function greetingVerbs(s, contact, group) {
    const { greeting } = chooseGreeting({ contact, group, settings: s, getGreeting: (id) => store.getGreeting(id) });
    const first = contact?.first_name;
    const verbs = [];
    const templated = greeting?.type === 'tts' && /\{(caller|first_name)\}/i.test(greeting.text || '');
    if (s.smart_greeting && first && !templated) verbs.push(say(s, `Hi ${first}.`));
    if (!greeting) verbs.push(say(s, builtinGreetingText(s.owner_name)));
    else if (greeting.type === 'tts') {
      verbs.push(el('Say', { voice: greeting.voice || s.tts_voice }, renderTemplate(greeting.text, { callerFirstName: first, ownerName: s.owner_name })));
    } else {
      verbs.push(el('Play', {}, url(`/media/greeting/${greeting.id}?s=${auth.mediaSig('greeting', greeting.id)}`)));
    }
    return verbs;
  }

  function voicemailTwiml(s, contact, group) {
    return response(
      // Callers can press any key to skip the greeting, or * to log in to phone access.
      el('Gather', { input: 'dtmf', numDigits: 1, timeout: 1, action: url('/twilio/greeting-key'), actionOnEmptyResult: 'false' },
        ...greetingVerbs(s, contact, group)),
      recordVerb(s),
      el('Hangup'),
    );
  }

  function shouldRing(s, call) {
    return s.mode === 'ring_first' && s.ring_number && !s.dnd && call.forwarded_from !== s.ring_number
      && !(s.away_enabled && (!s.away_until || new Date(s.away_until) > new Date()));
  }

  function dialTwiml(s, call) {
    return response(el('Dial', {
      timeout: s.ring_timeout,
      action: url('/twilio/dial-status'),
      callerId: call.from_number && !isAnonymous(call.from_number) ? call.from_number : undefined,
      answerOnBridge: 'true',
    }, el('Number', { url: s.ring_screen ? url(`/twilio/screen?${qs({ c: call.call_sid })}`) : undefined }, s.ring_number)));
  }

  /** Continue a call that has been allowed through. */
  function proceed(s, call, { allowRing = true } = {}) {
    const { contact, group } = context(call);
    if (allowRing && call.reason !== 'straight to voicemail' && shouldRing(s, call)) return dialTwiml(s, call);
    return voicemailTwiml(s, contact, group);
  }

  function ditchTwiml(s) {
    return response(
      el('Play', {}, url('/media/sit.wav')),
      el('Say', { voice: 'Polly.Joanna' }, 'The number you have dialed is not in service. Please check the number and try again.'),
      el('Hangup'),
    );
  }

  function challengeTwiml(s, call) {
    const digit = 1 + Math.floor(Math.random() * 9);
    const prompt = `To reach ${s.owner_name || 'this person'}, please press ${digit} now.`;
    const gather = () => el('Gather', { input: 'dtmf', numDigits: 1, timeout: 6, action: url(`/twilio/challenge?${qs({ d: digit, s: auth.mediaSig('challenge', `${call.call_sid}:${digit}`) })}`) }, say(s, prompt));
    return response(gather(), gather(), el('Hangup'));
  }

  // ---------- inbound call ----------
  router.post('/voice', async (req, res) => {
    const p = req.body;
    const s = store.getSettings();
    const from = normalizePhone(p.From);
    const to = normalizePhone(p.To);
    const callSid = p.CallSid;
    const forwardedFrom = normalizePhone(p.ForwardedFrom);

    // You, calling your own MyMail number from your phone: voicemail by phone.
    const pinHash = store.getInternal('phone_pin_hash');
    if (from && pinHash && s.owner_numbers.includes(from) && forwardedFrom !== from) {
      store.insertCall({ call_sid: callSid, from_number: from, to_number: to, disposition: 'owner', reason: 'phone access' });
      if (s.pin_skip_own_phone) return twiml(res, response(el('Redirect', {}, url(`/twilio/pa/menu?${qs({ t: auth.callToken(callSid) })}`))));
      return twiml(res, response(el('Redirect', {}, url('/twilio/pa/login'))));
    }

    const contact = store.findContactByPhone(from);
    const group = contact?.group_id ? store.getGroup(contact.group_id) : null;
    let callerName = (p.CallerName || '').trim() || null;
    if (!contact && !callerName && s.cnam_lookup && from && twilio.configured) {
      try {
        callerName = await Promise.race([
          twilio.lookupCallerName(from),
          new Promise((r) => setTimeout(() => r(''), 2500)),
        ]) || null;
      } catch (e) { log.warn('[lookup]', e.message); }
    }

    const decision = screenCall({
      from: p.From,
      contact, group,
      rules: store.listRules(),
      settings: s,
      callerName,
      stirVerstat: p.StirVerstat,
      addOns: p.AddOns,
      ownNumbers: [...s.owner_numbers, to, normalizePhone(config.twilio.number)].filter(Boolean),
      silentCalls: store.silentCallCount(from),
    });
    if (decision.rule) store.bumpRule(decision.rule.id);

    const call = store.insertCall({
      call_sid: callSid,
      from_number: from,
      to_number: to,
      forwarded_from: forwardedFrom || null,
      caller_name: contact ? contact.name : callerName,
      contact_id: contact?.id || null,
      disposition: DISPOSITION_FOR[decision.action] || 'incoming',
      reason: decision.action === 'voicemail' && !decision.reason.includes('spam') ? 'straight to voicemail' : decision.reason || null,
      spam_score: decision.score,
      is_spam: decision.isSpam,
    });

    switch (decision.action) {
      case 'block': return twiml(res, response(el('Reject', { reason: 'busy' })));
      case 'ditch': return twiml(res, ditchTwiml(s));
      case 'challenge': return twiml(res, challengeTwiml(s, call));
      case 'voicemail': return twiml(res, proceed(s, call, { allowRing: false }));
      default: return twiml(res, proceed(s, call));
    }
  });

  router.post('/challenge', (req, res) => {
    const s = store.getSettings();
    const callSid = req.body.CallSid;
    const call = store.getCallBySid(callSid);
    const d = String(req.query.d || '');
    const valid = auth.verifyMedia('challenge', `${callSid}:${d}`, req.query.s);
    if (call && valid && req.body.Digits === d) {
      store.updateCall(callSid, { disposition: 'incoming', reason: [call.reason, 'passed press-a-key check'].filter(Boolean).join('; ') });
      return twiml(res, proceed(s, store.getCallBySid(callSid)));
    }
    if (call) store.updateCall(callSid, { disposition: 'blocked', reason: 'failed press-a-key check' });
    twiml(res, response(el('Hangup')));
  });

  router.post('/greeting-key', (req, res) => {
    const s = store.getSettings();
    if (req.body.Digits === '*' && store.getInternal('phone_pin_hash')) {
      store.updateCall(req.body.CallSid, { disposition: 'owner', reason: 'phone access' });
      return twiml(res, response(el('Redirect', {}, url('/twilio/pa/login'))));
    }
    twiml(res, response(recordVerb(s), el('Hangup')));
  });

  router.post('/recorded', (req, res) => {
    const s = store.getSettings();
    const got = Number(req.body.RecordingDuration) >= 2;
    twiml(res, response(got ? say(s, 'Thanks. Your message has been saved. Goodbye.') : null, el('Hangup')));
  });

  router.post('/recording-status', (req, res) => {
    res.status(204).end();
    if (req.body.RecordingStatus && req.body.RecordingStatus !== 'completed') return;
    service.background(() => service.handleRecording(req.body));
  });

  router.post('/transcription', (req, res) => {
    res.status(204).end();
    service.background(() => service.handleTwilioTranscript(req.body));
  });

  router.post('/status', (req, res) => {
    res.status(204).end();
    if (['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(req.body.CallStatus)) service.callEnded(req.body.CallSid);
  });

  // ---------- ring-first mode ----------
  router.post('/screen', (req, res) => {
    const s = store.getSettings();
    const call = store.getCallBySid(req.query.c);
    if (!call) return twiml(res, response(el('Hangup')));
    const who = call.caller_name || speakPhone(call.from_number);
    twiml(res, response(
      el('Gather', { input: 'dtmf', numDigits: 1, timeout: 8, action: url(`/twilio/screen-accept?${qs({ c: call.call_sid })}`) },
        say(s, `MyMail call from ${who}. Press 1 to answer. Hang up to send it to voicemail.`)),
      el('Hangup'),
    ));
  });

  router.post('/screen-accept', (req, res) => {
    if (req.body.Digits === '1' && req.query.c) {
      store.updateCall(req.query.c, { answered: 1 });
      return twiml(res, response());
    }
    twiml(res, response(el('Hangup')));
  });

  router.post('/dial-status', (req, res) => {
    const s = store.getSettings();
    const call = store.getCallBySid(req.body.CallSid);
    if (!call) return twiml(res, response(el('Hangup')));
    const answered = call.answered || (req.body.DialCallStatus === 'completed' && !s.ring_screen);
    if (answered) {
      store.updateCall(call.call_sid, { answered: 1, disposition: 'answered' });
      return twiml(res, response(el('Hangup')));
    }
    twiml(res, proceed(s, call, { allowRing: false }));
  });

  // ---------- texts to your MyMail number ----------
  router.post('/sms', (req, res) => {
    const from = normalizePhone(req.body.From);
    const body = String(req.body.Body || '');
    store.logSms('in', 'inbound', from, body, 'received');
    twiml(res, response());
    service.background(() => service.forwardSms?.({ from, body }));
  });

  // ---------- phone access: dial in, enter PIN, hear messages ----------
  const pa = express.Router();
  router.use('/pa', pa);

  const menuUrl = (callSid) => url(`/twilio/pa/menu?${qs({ t: auth.callToken(callSid) })}`);

  pa.use((req, res, next) => {
    if (['/login', '/pin'].includes(req.path)) return next();
    if (!auth.verifyCallToken(req.body.CallSid, req.query.t)) return twiml(res, response(el('Hangup')));
    next();
  });

  pa.post('/login', (req, res) => {
    const s = store.getSettings();
    const n = Number(req.query.n || 0);
    twiml(res, response(
      el('Gather', { input: 'dtmf', finishOnKey: '#', timeout: 8, action: url(`/twilio/pa/pin?${qs({ n })}`) },
        say(s, 'Please enter your PIN, followed by the pound key.')),
      say(s, 'Goodbye.'), el('Hangup'),
    ));
  });

  pa.post('/pin', (req, res) => {
    const s = store.getSettings();
    const n = Number(req.query.n || 0) + 1;
    const hash = store.getInternal('phone_pin_hash');
    if (hash && /^\d{4,12}$/.test(req.body.Digits || '') && verifySecret(req.body.Digits, hash)) {
      return twiml(res, response(el('Redirect', {}, menuUrl(req.body.CallSid))));
    }
    if (n >= 3) return twiml(res, response(say(s, 'Too many attempts. Goodbye.'), el('Hangup')));
    twiml(res, response(say(s, 'That PIN is not correct.'), el('Redirect', {}, url(`/twilio/pa/login?${qs({ n })}`))));
  });

  pa.post('/menu', (req, res) => {
    const s = store.getSettings();
    const c = store.voicemailCounts();
    const t = req.query.t;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const options = [
      'To listen to your messages, press 1.',
      'For saved messages, press 2.',
      'To record a new greeting, press 3.',
      s.mode === 'ring_first' ? `To turn do not disturb ${s.dnd ? 'off' : 'on'}, press 4.` : null,
    ].filter(Boolean).join(' ');
    twiml(res, response(
      el('Gather', { input: 'dtmf', numDigits: 1, timeout: 8, action: url(`/twilio/pa/choice?${qs({ t })}`) },
        say(s, `You have ${plural(c.unread, 'new message')} and ${plural(c.saved, 'saved message')}. ${options}`)),
      say(s, 'Goodbye.'), el('Hangup'),
    ));
  });

  pa.post('/choice', (req, res) => {
    const s = store.getSettings();
    const t = req.query.t;
    switch (req.body.Digits) {
      case '1': return twiml(res, response(el('Redirect', {}, url(`/twilio/pa/play?${qs({ t, f: 'inbox', i: 0 })}`))));
      case '2': return twiml(res, response(el('Redirect', {}, url(`/twilio/pa/play?${qs({ t, f: 'saved', i: 0 })}`))));
      case '3': return twiml(res, response(el('Redirect', {}, url(`/twilio/pa/greeting?${qs({ t })}`))));
      case '4':
        if (s.mode === 'ring_first') {
          store.updateSettings({ dnd: !s.dnd });
          return twiml(res, response(say(s, `Do not disturb is now ${s.dnd ? 'off' : 'on'}.`), el('Redirect', {}, menuUrl(req.body.CallSid))));
        }
      // falls through
      default: return twiml(res, response(el('Redirect', {}, menuUrl(req.body.CallSid))));
    }
  });

  function phoneList(folder) {
    if (folder === 'saved') return store.all(`SELECT id FROM voicemails WHERE ready = 1 AND folder = 'saved' ORDER BY created_at DESC`);
    // Unheard first (oldest first, like a classic answering machine), then the rest of the inbox.
    return store.all(`SELECT id FROM voicemails WHERE ready = 1 AND folder = 'inbox' ORDER BY is_read ASC, created_at ASC`);
  }

  function spokenDate(iso, tz) {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  }

  pa.post('/play', (req, res) => {
    const s = store.getSettings();
    const { t, f } = req.query;
    const i = Number(req.query.i || 0);
    const list = phoneList(f);
    if (i >= list.length) {
      const msg = list.length || req.query.c ? 'End of messages.' : 'You have no messages.';
      return twiml(res, response(say(s, msg), el('Redirect', {}, menuUrl(req.body.CallSid))));
    }
    const vm = store.getVoicemail(list[i].id);
    store.updateVoicemail(vm.id, { is_read: 1 });
    const who = vm.contact_name || (vm.caller_name && !/wireless caller/i.test(vm.caller_name) ? vm.caller_name : null) || speakPhone(vm.from_number);
    const action = url(`/twilio/pa/msg?${qs({ t, f, i, id: vm.id })}`);
    twiml(res, response(
      el('Gather', { input: 'dtmf', numDigits: 1, timeout: 6, action },
        say(s, `Message ${i + 1} of ${list.length}. From ${who}. ${spokenDate(vm.created_at, s.timezone)}.`),
        vm.audio_file
          ? el('Play', {}, url(`/media/vm/${vm.id}?s=${auth.mediaSig('vm', vm.id)}`))
          : say(s, 'This message is still being processed.'),
        say(s, 'To replay, press 1. To save, press 2. To delete, press 3. To call back, press 4. For the next message, press pound. For the main menu, press star.')),
      el('Redirect', {}, url(`/twilio/pa/play?${qs({ t, f, i: i + 1, c: 1 })}`)),
    ));
  });

  pa.post('/msg', (req, res) => {
    const s = store.getSettings();
    const { t, f } = req.query;
    const i = Number(req.query.i || 0);
    const vm = store.getVoicemail(Number(req.query.id));
    const go = (idx, pre) => twiml(res, response(pre ? say(s, pre) : null, el('Redirect', {}, url(`/twilio/pa/play?${qs({ t, f, i: idx, c: 1 })}`))));
    if (!vm) return go(i);
    switch (req.body.Digits) {
      case '1': return go(i);
      case '2': case '9':
        if (vm.folder === 'saved') return go(i + 1, 'Message saved.');
        store.updateVoicemail(vm.id, { folder: 'saved' });
        return go(i, 'Message saved.');
      case '3': case '7':
        store.updateVoicemail(vm.id, { folder: 'trash', trashed_at: new Date().toISOString() });
        return go(i, 'Message deleted.');
      case '4':
        if (!vm.from_number || isAnonymous(vm.from_number)) return go(i, 'This caller did not leave a number.');
        return twiml(res, response(say(s, 'Calling back.'), el('Dial', { callerId: req.body.To || config.twilio.number }, vm.from_number)));
      case '*': return twiml(res, response(el('Redirect', {}, menuUrl(req.body.CallSid))));
      default: return go(i + 1);
    }
  });

  pa.post('/greeting', (req, res) => {
    const s = store.getSettings();
    const t = req.query.t;
    twiml(res, response(
      say(s, 'After the tone, record your greeting. Press pound when you are finished.'),
      el('Record', { maxLength: 90, playBeep: 'true', finishOnKey: '#', timeout: 5, trim: 'trim-silence', action: url(`/twilio/pa/greeting-review?${qs({ t })}`) }),
      el('Redirect', {}, menuUrl(req.body.CallSid)),
    ));
  });

  pa.post('/greeting-review', (req, res) => {
    const s = store.getSettings();
    const t = req.query.t;
    const { RecordingUrl, RecordingSid, RecordingDuration } = req.body;
    if (!RecordingSid || Number(RecordingDuration) < 1) {
      return twiml(res, response(say(s, 'No greeting was recorded.'), el('Redirect', {}, menuUrl(req.body.CallSid))));
    }
    twiml(res, response(
      el('Gather', { input: 'dtmf', numDigits: 1, timeout: 8, action: url(`/twilio/pa/greeting-confirm?${qs({ t, rec: RecordingSid })}`) },
        say(s, 'Here is your new greeting.'),
        el('Play', {}, RecordingUrl),
        say(s, 'To use this greeting, press 1. To record it again, press 2. To cancel, press 3.')),
      el('Redirect', {}, url(`/twilio/pa/greeting-confirm?${qs({ t, rec: RecordingSid })}`)),
    ));
  });

  pa.post('/greeting-confirm', async (req, res) => {
    const s = store.getSettings();
    const t = req.query.t;
    const rec = String(req.query.rec || '');
    const digit = req.body.Digits;
    if (digit === '1') {
      try {
        const buf = await twilio.downloadRecording(rec);
        const file = `phone-${Date.now()}.mp3`;
        fs.writeFileSync(path.join(service.greetingDir, file), buf);
        const label = new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
        const g = store.createGreeting({ name: `Recorded by phone ${label}`, type: 'audio', audio_file: file });
        store.updateSettings({ default_greeting_id: g.id });
        service.background(() => service.bestEffortDeleteRecording(rec));
        return twiml(res, response(say(s, 'Your greeting has been saved.'), el('Redirect', {}, menuUrl(req.body.CallSid))));
      } catch (e) {
        log.error('[greeting]', e.message);
        return twiml(res, response(say(s, 'Sorry, the greeting could not be saved.'), el('Redirect', {}, menuUrl(req.body.CallSid))));
      }
    }
    service.background(() => service.bestEffortDeleteRecording(rec));
    if (digit === '2') return twiml(res, response(el('Redirect', {}, url(`/twilio/pa/greeting?${qs({ t })}`))));
    twiml(res, response(say(s, 'Greeting not changed.'), el('Redirect', {}, menuUrl(req.body.CallSid))));
  });

  return router;
}

/** Audio Twilio fetches while a call is in progress. No session, so URLs are signed. */
function createMediaRouter({ config, store, auth }) {
  const router = express.Router();
  const sit = sitToneWav();

  router.get('/sit.wav', (req, res) => {
    res.type('audio/wav').set('Cache-Control', 'public, max-age=86400').send(sit);
  });

  router.get('/greeting/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!auth.verifyMedia('greeting', id, req.query.s)) return res.status(403).end();
    const g = store.getGreeting(id);
    if (!g?.audio_file) return res.status(404).end();
    res.sendFile(path.join(config.dataDir, 'greetings', g.audio_file));
  });

  router.get('/vm/:id', (req, res) => {
    const id = Number(req.params.id);
    const ok = auth.verifyMedia('vm', id, req.query.s) || (req.query.e && auth.verifyMedia('share', id, req.query.s, req.query.e));
    if (!ok) return res.status(403).end();
    const vm = store.getVoicemail(id);
    if (!vm?.audio_file || vm.folder === 'trash' && req.query.e) return res.status(404).end();
    res.sendFile(path.join(config.dataDir, 'voicemails', vm.audio_file));
  });

  return router;
}

module.exports = { createVoiceRouter, createMediaRouter };
