'use strict';
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { hashSecret } = require('../auth');
const { normalizePhone, formatPhone } = require('../phone');
const { contactsFromCsv, contactsFromVcard, rulesFromText, contactsToCsv } = require('../importers');
const { CALL_ACTIONS, ValidationError } = require('../db');

const AUDIO_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav' };

function createApiRouter({ config, store, twilio, auth, service, notifier, transcriber, links }) {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const id = (req) => Number(req.params.id);

  // ---------- session ----------
  router.post('/login', (req, res) => {
    const { ok, locked } = auth.checkPassword(req.ip, req.body?.password);
    if (locked) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    if (!ok) return res.status(401).json({ error: 'Wrong password' });
    auth.issueSession(res);
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => { auth.clearSession(res); res.json({ ok: true }); });
  router.get('/me', (req, res) => res.json({ authed: auth.isAuthed(req) }));

  router.use(auth.requireAuth);

  // ---------- dashboard ----------
  router.get('/summary', (req, res) => {
    const since = new Date(Date.now() - 7 * 864e5).toISOString();
    const week = store.get(`SELECT COUNT(*) AS calls,
        SUM(disposition IN ('blocked','ditched')) AS blocked,
        SUM(is_spam) AS spam, SUM(disposition = 'voicemail') AS voicemails
      FROM calls WHERE created_at >= ?`, since);
    const allTime = store.get(`SELECT SUM(disposition IN ('blocked','ditched')) AS blocked FROM calls`);
    const s = store.getSettings();
    res.json({
      counts: store.voicemailCounts(),
      week: { calls: week.calls || 0, blocked: week.blocked || 0, spam: week.spam || 0, voicemails: week.voicemails || 0 },
      blockedAllTime: allTime.blocked || 0,
      setup: {
        twilio: twilio.configured,
        twilioNumber: config.twilio.number || null,
        publicUrl: config.publicBaseUrl,
        publicUrlLooksLocal: /localhost|127\.0\.0\.1/.test(config.publicBaseUrl),
        email: notifier.mailConfigured(),
        whisper: transcriber.configured,
        ownerNumber: s.owner_numbers.length > 0,
        greeting: Boolean(s.default_greeting_id),
        pin: Boolean(store.getInternal('phone_pin_hash')),
      },
    });
  });

  // ---------- voicemail ----------
  function decorate(vm) {
    if (!vm) return vm;
    return { ...vm, from_display: formatPhone(vm.from_number), audio_url: vm.audio_file ? `/api/voicemails/${vm.id}/audio` : null };
  }

  router.get('/voicemails', (req, res) => {
    const { folder = 'inbox', q = '', limit = 100, offset = 0, unread, spam } = req.query;
    res.json({
      items: store.listVoicemails({
        folder, q, limit: Math.min(Number(limit) || 100, 500), offset: Number(offset) || 0,
        unreadOnly: unread === '1', spam: spam === undefined ? null : spam === '1',
      }).map(decorate),
      counts: store.voicemailCounts(),
    });
  });

  router.get('/voicemails/:id', (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm) return res.status(404).json({ error: 'not found' });
    const history = vm.from_number ? store.all(`SELECT id, created_at, duration, folder FROM voicemails WHERE from_number = ? AND id != ? AND ready = 1 ORDER BY created_at DESC LIMIT 10`, vm.from_number, vm.id) : [];
    res.json({ ...decorate(vm), history });
  });

  router.get('/voicemails/:id/audio', (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm?.audio_file) return res.status(404).end();
    const file = path.join(service.vmDir, vm.audio_file);
    if (req.query.download) {
      const who = (vm.contact_name || vm.from_number || 'unknown').replace(/[^\w+ -]/g, '');
      res.attachment(`voicemail-${who}-${vm.created_at.slice(0, 16).replace(/[:T]/g, '-')}${path.extname(file)}`);
    }
    res.sendFile(file);
  });

  router.patch('/voicemails/:id', (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm) return res.status(404).json({ error: 'not found' });
    const b = req.body || {};
    const fields = {};
    if ('is_read' in b) fields.is_read = b.is_read ? 1 : 0;
    if ('is_spam' in b) fields.is_spam = b.is_spam ? 1 : 0;
    if ('note' in b) fields.note = String(b.note || '').slice(0, 2000) || null;
    if ('transcript' in b) { fields.transcript = String(b.transcript || ''); fields.transcript_status = 'completed'; }
    if ('folder' in b) {
      if (!['inbox', 'saved', 'trash'].includes(b.folder)) return res.status(400).json({ error: 'bad folder' });
      fields.folder = b.folder;
      fields.trashed_at = b.folder === 'trash' ? new Date().toISOString() : null;
    }
    res.json(decorate(store.updateVoicemail(vm.id, fields)));
  });

  router.post('/voicemails/bulk', (req, res) => {
    const { ids = [], action } = req.body || {};
    const now = new Date().toISOString();
    store.tx(() => {
      for (const vid of ids.map(Number)) {
        if (action === 'read') store.updateVoicemail(vid, { is_read: 1 });
        else if (action === 'unread') store.updateVoicemail(vid, { is_read: 0 });
        else if (action === 'trash') store.updateVoicemail(vid, { folder: 'trash', trashed_at: now });
        else if (action === 'save') store.updateVoicemail(vid, { folder: 'saved', trashed_at: null });
        else if (action === 'inbox') store.updateVoicemail(vid, { folder: 'inbox', trashed_at: null });
        else throw new ValidationError('unknown action');
      }
    });
    res.json({ ok: true, counts: store.voicemailCounts() });
  });

  router.delete('/voicemails/:id', (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm) return res.status(404).json({ error: 'not found' });
    service.removeVoicemailFiles(vm);
    store.run('DELETE FROM voicemails WHERE id = ?', vm.id);
    res.json({ ok: true });
  });

  router.post('/trash/empty', (req, res) => {
    const items = store.all(`SELECT * FROM voicemails WHERE folder = 'trash'`);
    for (const vm of items) service.removeVoicemailFiles(vm);
    store.run(`DELETE FROM voicemails WHERE folder = 'trash'`);
    res.json({ ok: true, deleted: items.length });
  });

  router.post('/voicemails/:id/share', (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm) return res.status(404).json({ error: 'not found' });
    const days = Math.min(Math.max(Number(req.body?.days) || 7, 1), 90);
    res.json({ url: links.share(vm.id, Date.now() + days * 864e5), days });
  });

  router.post('/voicemails/:id/forward', wrap(async (req, res) => {
    const vm = store.getVoicemail(id(req));
    if (!vm) return res.status(404).json({ error: 'not found' });
    const to = String(req.body?.email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ error: 'enter a valid email address' });
    await notifier.forwardVoicemail(vm, to, String(req.body?.note || '').slice(0, 1000));
    res.json({ ok: true });
  }));

  router.post('/voicemails/:id/transcribe', wrap(async (req, res) => {
    res.json(decorate(await service.retranscribe(id(req))));
  }));

  // ---------- call log ----------
  router.get('/calls', (req, res) => {
    const { filter = 'all', q = '', limit = 200, offset = 0 } = req.query;
    res.json({ items: store.listCalls({ filter, q, limit: Math.min(Number(limit) || 200, 1000), offset: Number(offset) || 0 })
      .map((c) => ({ ...c, from_display: formatPhone(c.from_number) })) });
  });

  router.delete('/calls', (req, res) => {
    store.run('DELETE FROM calls');
    res.json({ ok: true });
  });

  /** One-tap block/allow from the call log or a voicemail. Contacts get their action set; others get a rule. */
  router.post('/numbers/action', (req, res) => {
    const phone = normalizePhone(req.body?.number);
    const action = req.body?.action;
    if (!phone) return res.status(400).json({ error: 'invalid number' });
    if (action !== 'clear' && !CALL_ACTIONS.includes(action)) return res.status(400).json({ error: 'invalid action' });
    const contact = store.findContactByPhone(phone);
    if (contact) {
      const { phones, ...rest } = contact;
      store.saveContact({ ...rest, phones, action: action === 'clear' || action === 'allow' ? null : action }, contact.id);
    }
    store.deleteRulesForNumber(phone);
    if (!contact && action !== 'clear') store.addRule({ pattern: phone, match_type: 'exact', action, label: req.body?.label || null });
    if (['block', 'ditch'].includes(action)) {
      store.run('UPDATE voicemails SET is_spam = 1 WHERE from_number = ?', phone);
    }
    res.json({ ok: true, contact: contact ? store.getContact(contact.id) : null });
  });

  // ---------- contacts & groups ----------
  router.get('/contacts', (req, res) => res.json({ items: store.listContacts({ q: req.query.q || '', groupId: req.query.group ? Number(req.query.group) : null }) }));
  router.post('/contacts', (req, res) => res.status(201).json(store.saveContact(req.body)));
  router.get('/contacts/export.csv', (req, res) => {
    const groups = new Map(store.listGroups().map((g) => [g.id, g]));
    res.attachment('mymail-contacts.csv').type('text/csv').send(contactsToCsv(store.listContacts(), groups));
  });
  router.get('/contacts/:id', (req, res) => {
    const c = store.getContact(id(req));
    c ? res.json(c) : res.status(404).json({ error: 'not found' });
  });
  router.put('/contacts/:id', (req, res) => {
    if (!store.getContact(id(req))) return res.status(404).json({ error: 'not found' });
    res.json(store.saveContact(req.body, id(req)));
  });
  router.delete('/contacts/:id', (req, res) => { store.deleteContact(id(req)); res.json({ ok: true }); });

  router.post('/contacts/import', express.text({ type: '*/*', limit: '10mb' }), (req, res) => {
    const text = typeof req.body === 'string' ? req.body : '';
    const parsed = /BEGIN:VCARD/i.test(text) ? contactsFromVcard(text) : contactsFromCsv(text);
    const groupId = req.query.group ? Number(req.query.group) : null;
    let created = 0;
    let merged = 0;
    store.tx(() => {
      for (const c of parsed) {
        const existing = c.phones.map((p) => store.findContactByPhone(p)).find(Boolean);
        if (existing) {
          const phones = [...existing.phones.map((p) => p.phone), ...c.phones];
          const { phones: _, ...rest } = existing;
          store.saveContact({ ...rest, email: existing.email || c.email, phones }, existing.id);
          merged++;
        } else {
          store.saveContact({ ...c, group_id: groupId });
          created++;
        }
      }
    });
    res.json({ found: parsed.length, created, merged });
  });

  router.get('/groups', (req, res) => res.json({ items: store.listGroups() }));
  router.post('/groups', (req, res) => res.status(201).json(store.saveGroup(req.body)));
  router.put('/groups/:id', (req, res) => {
    if (!store.getGroup(id(req))) return res.status(404).json({ error: 'not found' });
    res.json(store.saveGroup(req.body, id(req)));
  });
  router.delete('/groups/:id', (req, res) => { store.deleteGroup(id(req)); res.json({ ok: true }); });

  // ---------- greetings ----------
  const decorateGreeting = (g) => ({ ...g, audio_url: g.audio_file ? `/api/greetings/${g.id}/audio` : null });
  router.get('/greetings', (req, res) => res.json({ items: store.listGreetings().map(decorateGreeting) }));

  router.post('/greetings', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const text = String(req.body?.text || '').trim();
    if (!name || !text) return res.status(400).json({ error: 'name and text are required' });
    const g = store.createGreeting({ name, type: 'tts', text, voice: req.body.voice || null });
    if (req.body.make_default) store.updateSettings({ default_greeting_id: g.id });
    res.status(201).json(decorateGreeting(g));
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, service.greetingDir),
      filename: (req, file, cb) => cb(null, `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${AUDIO_EXT[file.mimetype] || path.extname(file.originalname).toLowerCase()}`),
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, Boolean(AUDIO_EXT[file.mimetype]) || ['.mp3', '.wav'].includes(ext));
    },
  });

  router.post('/greetings/upload', upload.single('audio'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Upload an MP3 or WAV file (phones can only play those formats)' });
    const name = String(req.body?.name || '').trim() || 'Uploaded greeting';
    const g = store.createGreeting({ name, type: 'audio', audio_file: req.file.filename });
    if (req.body.make_default === 'true') store.updateSettings({ default_greeting_id: g.id });
    res.status(201).json(decorateGreeting(g));
  });

  router.get('/greetings/:id/audio', (req, res) => {
    const g = store.getGreeting(id(req));
    if (!g?.audio_file) return res.status(404).end();
    res.sendFile(path.join(service.greetingDir, g.audio_file));
  });

  router.put('/greetings/:id', (req, res) => {
    const g = store.updateGreeting(id(req), req.body || {});
    g ? res.json(decorateGreeting(g)) : res.status(404).json({ error: 'not found' });
  });

  router.delete('/greetings/:id', (req, res) => {
    const g = store.deleteGreeting(id(req));
    if (g?.audio_file) fs.rmSync(path.join(service.greetingDir, g.audio_file), { force: true });
    res.json({ ok: true });
  });

  // ---------- blocking rules ----------
  router.get('/rules', (req, res) => res.json({ items: store.listRules() }));
  router.post('/rules', (req, res) => res.status(201).json(store.addRule({ ...req.body, source: 'manual' })));
  router.delete('/rules/:id', (req, res) => { store.deleteRule(id(req)); res.json({ ok: true }); });
  router.post('/rules/import', express.text({ type: '*/*', limit: '20mb' }), (req, res) => {
    const action = CALL_ACTIONS.includes(req.query.action) ? req.query.action : 'ditch';
    const rules = rulesFromText(typeof req.body === 'string' ? req.body : '', action);
    let added = 0;
    const errors = [];
    store.tx(() => {
      for (const r of rules) {
        try { store.addRule(r); added++; } catch (e) { if (errors.length < 10) errors.push(`${r.pattern}: ${e.message}`); }
      }
    });
    res.json({ added, skipped: rules.length - added, errors });
  });
  router.get('/rules/export.txt', (req, res) => {
    const lines = store.listRules().map((r) => `${r.pattern}${r.match_type === 'prefix' ? '*' : ''}${r.label ? `, ${r.label}` : ''}`);
    res.attachment('mymail-blocklist.txt').type('text/plain').send(`# MyMail block list\n${lines.join('\n')}\n`);
  });

  // ---------- settings ----------
  router.get('/settings', (req, res) => {
    res.json({ ...store.getSettings(), phone_pin_set: Boolean(store.getInternal('phone_pin_hash')), twilio_number: config.twilio.number || null });
  });
  router.put('/settings', (req, res) => {
    const s = store.updateSettings(req.body || {});
    res.json({ ...s, phone_pin_set: Boolean(store.getInternal('phone_pin_hash')), twilio_number: config.twilio.number || null });
  });
  router.post('/settings/pin', (req, res) => {
    const pin = String(req.body?.pin ?? '');
    if (pin === '') { store.setInternal('phone_pin_hash', null); return res.json({ ok: true, phone_pin_set: false }); }
    if (!/^\d{4,12}$/.test(pin)) return res.status(400).json({ error: 'PIN must be 4 to 12 digits' });
    store.setInternal('phone_pin_hash', hashSecret(pin));
    res.json({ ok: true, phone_pin_set: true });
  });

  router.post('/notify/test', wrap(async (req, res) => {
    const r = await notifier.test();
    if (!r.sent.length && !r.errors.length) return res.status(400).json({ error: 'No notification channels are turned on yet.' });
    res.json(r);
  }));

  router.get('/sms', (req, res) => res.json({ items: store.listSms(200).map((m) => ({ ...m, number_display: formatPhone(m.number) })) }));

  router.use((err, req, res, _next) => {
    const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
    if (status >= 500) console.error('[api]', err);
    res.status(status).json({ error: err.message || 'server error' });
  });

  return router;
}

module.exports = { createApiRouter };
