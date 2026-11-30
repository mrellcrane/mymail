'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { normalizePhone } = require('./phone');

const DEFAULT_SETTINGS = {
  // You
  owner_name: '',
  owner_numbers: [], // your own cell number(s), E.164. Used for phone access and SMS alerts.
  pin_skip_own_phone: false, // skip the PIN when calling in from one of owner_numbers (caller ID can be spoofed)
  timezone: 'America/New_York',

  // Call handling
  mode: 'voicemail', // 'voicemail' (carrier forwards unanswered calls here) | 'ring_first' (this is your public number)
  ring_number: '',
  ring_timeout: 20,
  ring_screen: true, // in ring_first mode, announce the caller and require "press 1" so your cell's own voicemail can't answer
  dnd: false,
  max_message_seconds: 180,

  // Greetings
  default_greeting_id: null,
  smart_greeting: true, // say "Hi Sam," to known contacts before the greeting
  tts_voice: 'Polly.Joanna-Neural',
  business_hours_enabled: false,
  business_hours: {
    mon: ['09:00', '17:00'], tue: ['09:00', '17:00'], wed: ['09:00', '17:00'],
    thu: ['09:00', '17:00'], fri: ['09:00', '17:00'], sat: null, sun: null,
  },
  after_hours_greeting_id: null,
  away_enabled: false,
  away_until: null, // ISO timestamp, optional
  away_greeting_id: null,

  // Spam and blocking
  spam_action: 'ditch', // 'ditch' (play "not in service") | 'block' (busy) | 'voicemail' (allow message, flag spam)
  anonymous_action: 'voicemail', // 'voicemail' | 'challenge' | 'ditch' | 'block'
  screen_unknown: false, // make callers not in contacts press a random digit (stops robocallers)
  spam_threshold: 70,
  neighbor_spoof_detection: true,
  use_stir_shaken: true,
  cnam_lookup: false, // Twilio Lookup caller name for unknown numbers (~$0.01 each)

  // Auto-reply texts
  auto_reply_enabled: false,
  auto_reply_text: "Sorry I missed your call. I'll get back to you as soon as I can.",
  auto_reply_scope: 'voicemail', // 'voicemail' (only callers who left a message) | 'missed' (all missed calls)
  auto_reply_contacts_only: true,
  auto_reply_cooldown_hours: 12,

  // Notifications
  notify_email: '',
  notify_email_attach_audio: true,
  notify_sms: false,
  notify_ntfy_url: '',
  notify_webhook_url: '',
  notify_missed_calls: false,
  notify_blocked_calls: false,
  forward_sms: true, // forward texts sent to your MyMail number

  // Transcription
  transcription: 'twilio', // 'twilio' | 'whisper' | 'none'

  // Housekeeping
  delete_from_twilio: true,
  trash_retention_days: 30,
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  action TEXT,            -- null = normal, or 'voicemail' | 'block' | 'ditch'
  greeting_id INTEGER,
  auto_reply TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  first_name TEXT,
  email TEXT,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  greeting_id INTEGER,
  action TEXT,            -- null = use group, or 'allow' | 'voicemail' | 'block' | 'ditch'
  auto_reply TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS contact_phones (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  label TEXT,
  PRIMARY KEY (contact_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_contact_phones_phone ON contact_phones(phone);

CREATE TABLE IF NOT EXISTS greetings (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,     -- 'tts' | 'audio'
  text TEXT,
  voice TEXT,
  audio_file TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL,
  match_type TEXT NOT NULL DEFAULT 'exact', -- 'exact' | 'prefix'
  action TEXT NOT NULL,   -- 'allow' | 'voicemail' | 'block' | 'ditch'
  label TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  hits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (pattern, match_type)
);

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY,
  call_sid TEXT UNIQUE,
  from_number TEXT,
  to_number TEXT,
  forwarded_from TEXT,
  caller_name TEXT,
  contact_id INTEGER,
  disposition TEXT NOT NULL,  -- see screening.js / routes
  reason TEXT,
  spam_score INTEGER NOT NULL DEFAULT 0,
  is_spam INTEGER NOT NULL DEFAULT 0,
  answered INTEGER NOT NULL DEFAULT 0,
  ended_at TEXT,
  finalized_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_calls_from ON calls(from_number);
CREATE INDEX IF NOT EXISTS idx_calls_created ON calls(created_at);

CREATE TABLE IF NOT EXISTS voicemails (
  id INTEGER PRIMARY KEY,
  recording_sid TEXT UNIQUE,
  call_sid TEXT,
  from_number TEXT,
  caller_name TEXT,
  contact_id INTEGER,
  duration INTEGER NOT NULL DEFAULT 0,
  audio_file TEXT,
  transcript TEXT,
  transcript_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'completed' | 'failed' | 'none'
  folder TEXT NOT NULL DEFAULT 'inbox', -- 'inbox' | 'saved' | 'trash'
  is_read INTEGER NOT NULL DEFAULT 0,
  is_spam INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  notified_at TEXT,
  trashed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_vm_folder ON voicemails(folder, created_at);

CREATE TABLE IF NOT EXISTS sms_log (
  id INTEGER PRIMARY KEY,
  direction TEXT NOT NULL,  -- 'out' | 'in'
  kind TEXT NOT NULL,       -- 'auto_reply' | 'notify' | 'inbound'
  number TEXT NOT NULL,
  body TEXT,
  status TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sms_number ON sms_log(number, created_at);
`;

function nowIso() {
  return new Date().toISOString();
}

class Store {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }
  all(sql, ...p) { return this.db.prepare(sql).all(...p).map(plain); }
  get(sql, ...p) { const r = this.db.prepare(sql).get(...p); return r ? plain(r) : null; }
  run(sql, ...p) { return this.db.prepare(sql).run(...p); }

  /** Run fn in a transaction. Nested calls join the outer transaction. */
  tx(fn) {
    if (this.depth) return fn();
    this.depth = 1;
    this.db.exec('BEGIN');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; } finally { this.depth = 0; }
  }

  // ---------- settings ----------
  getSettings() {
    const out = structuredClone(DEFAULT_SETTINGS);
    for (const { key, value } of this.all('SELECT key, value FROM settings')) {
      if (key in DEFAULT_SETTINGS) out[key] = JSON.parse(value);
    }
    return out;
  }

  getInternal(key) {
    const r = this.get('SELECT value FROM settings WHERE key = ?', `_${key}`);
    return r ? JSON.parse(r.value) : null;
  }

  setInternal(key, value) {
    this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      `_${key}`, JSON.stringify(value));
  }

  updateSettings(patch) {
    const clean = validateSettings(patch);
    this.tx(() => {
      for (const [k, v] of Object.entries(clean)) {
        this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          k, JSON.stringify(v));
      }
    });
    return this.getSettings();
  }

  // ---------- contacts ----------
  findContactByPhone(phone) {
    if (!phone) return null;
    const row = this.get(
      `SELECT c.* FROM contacts c JOIN contact_phones p ON p.contact_id = c.id WHERE p.phone = ? ORDER BY c.id LIMIT 1`,
      phone);
    return row ? this.hydrateContact(row) : null;
  }

  hydrateContact(row) {
    row.phones = this.all('SELECT phone, label FROM contact_phones WHERE contact_id = ? ORDER BY rowid', row.id);
    return row;
  }

  getContact(id) {
    const row = this.get('SELECT * FROM contacts WHERE id = ?', id);
    return row ? this.hydrateContact(row) : null;
  }

  listContacts({ q = '', groupId = null } = {}) {
    const where = [];
    const params = [];
    if (q) {
      where.push(`(c.name LIKE ? OR c.email LIKE ? OR EXISTS (SELECT 1 FROM contact_phones p WHERE p.contact_id = c.id AND p.phone LIKE ?))`);
      const like = `%${q}%`;
      params.push(like, like, `%${q.replace(/\D/g, '') || q}%`);
    }
    if (groupId) { where.push('c.group_id = ?'); params.push(groupId); }
    const rows = this.all(`SELECT c.* FROM contacts c ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.name COLLATE NOCASE`, ...params);
    const phones = this.all('SELECT contact_id, phone, label FROM contact_phones ORDER BY rowid');
    const byId = new Map();
    for (const p of phones) {
      if (!byId.has(p.contact_id)) byId.set(p.contact_id, []);
      byId.get(p.contact_id).push({ phone: p.phone, label: p.label });
    }
    for (const r of rows) r.phones = byId.get(r.id) || [];
    return rows;
  }

  saveContact(input, id = null) {
    const c = validateContact(input);
    return this.tx(() => {
      if (id) {
        this.run(`UPDATE contacts SET name=?, first_name=?, email=?, group_id=?, greeting_id=?, action=?, auto_reply=?, notes=? WHERE id=?`,
          c.name, c.first_name, c.email, c.group_id, c.greeting_id, c.action, c.auto_reply, c.notes, id);
        this.run('DELETE FROM contact_phones WHERE contact_id = ?', id);
      } else {
        id = Number(this.run(`INSERT INTO contacts (name, first_name, email, group_id, greeting_id, action, auto_reply, notes) VALUES (?,?,?,?,?,?,?,?)`,
          c.name, c.first_name, c.email, c.group_id, c.greeting_id, c.action, c.auto_reply, c.notes).lastInsertRowid);
      }
      for (const p of c.phones) {
        this.run('INSERT OR IGNORE INTO contact_phones (contact_id, phone, label) VALUES (?,?,?)', id, p.phone, p.label);
      }
      return this.getContact(id);
    });
  }

  deleteContact(id) { this.run('DELETE FROM contacts WHERE id = ?', id); }

  // ---------- groups ----------
  listGroups() {
    return this.all(`SELECT g.*, (SELECT COUNT(*) FROM contacts c WHERE c.group_id = g.id) AS contact_count FROM groups g ORDER BY g.name COLLATE NOCASE`);
  }
  getGroup(id) { return id ? this.get('SELECT * FROM groups WHERE id = ?', id) : null; }
  saveGroup(input, id = null) {
    const g = validateGroup(input);
    if (id) {
      this.run('UPDATE groups SET name=?, action=?, greeting_id=?, auto_reply=? WHERE id=?', g.name, g.action, g.greeting_id, g.auto_reply, id);
    } else {
      id = Number(this.run('INSERT INTO groups (name, action, greeting_id, auto_reply) VALUES (?,?,?,?)', g.name, g.action, g.greeting_id, g.auto_reply).lastInsertRowid);
    }
    return this.getGroup(id);
  }
  deleteGroup(id) { this.run('DELETE FROM groups WHERE id = ?', id); }

  // ---------- greetings ----------
  listGreetings() { return this.all('SELECT * FROM greetings ORDER BY created_at DESC'); }
  getGreeting(id) { return id ? this.get('SELECT * FROM greetings WHERE id = ?', id) : null; }
  createGreeting({ name, type, text = null, voice = null, audio_file = null }) {
    const id = Number(this.run('INSERT INTO greetings (name, type, text, voice, audio_file) VALUES (?,?,?,?,?)',
      name, type, text, voice, audio_file).lastInsertRowid);
    return this.getGreeting(id);
  }
  updateGreeting(id, { name, text, voice }) {
    const g = this.getGreeting(id);
    if (!g) return null;
    this.run('UPDATE greetings SET name=?, text=?, voice=? WHERE id=?', name ?? g.name, g.type === 'tts' ? (text ?? g.text) : g.text, voice ?? g.voice, id);
    return this.getGreeting(id);
  }
  deleteGreeting(id) {
    const g = this.getGreeting(id);
    this.tx(() => {
      this.run('DELETE FROM greetings WHERE id = ?', id);
      this.run('UPDATE contacts SET greeting_id = NULL WHERE greeting_id = ?', id);
      this.run('UPDATE groups SET greeting_id = NULL WHERE greeting_id = ?', id);
      const s = this.getSettings();
      const patch = {};
      for (const k of ['default_greeting_id', 'after_hours_greeting_id', 'away_greeting_id']) if (s[k] === id) patch[k] = null;
      if (Object.keys(patch).length) this.updateSettings(patch);
    });
    return g;
  }

  // ---------- rules ----------
  listRules() { return this.all('SELECT * FROM rules ORDER BY created_at DESC, id DESC'); }
  addRule({ pattern, match_type = 'exact', action = 'block', label = null, source = 'manual' }) {
    const r = validateRule({ pattern, match_type, action, label, source });
    this.run(`INSERT INTO rules (pattern, match_type, action, label, source) VALUES (?,?,?,?,?)
              ON CONFLICT(pattern, match_type) DO UPDATE SET action = excluded.action, label = COALESCE(excluded.label, rules.label)`,
      r.pattern, r.match_type, r.action, r.label, r.source);
    return this.get('SELECT * FROM rules WHERE pattern = ? AND match_type = ?', r.pattern, r.match_type);
  }
  deleteRule(id) { this.run('DELETE FROM rules WHERE id = ?', id); }
  deleteRulesForNumber(phone) { this.run(`DELETE FROM rules WHERE pattern = ? AND match_type = 'exact'`, phone); }
  bumpRule(id) { this.run('UPDATE rules SET hits = hits + 1 WHERE id = ?', id); }

  // ---------- calls ----------
  insertCall(c) {
    this.run(`INSERT INTO calls (call_sid, from_number, to_number, forwarded_from, caller_name, contact_id, disposition, reason, spam_score, is_spam)
              VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(call_sid) DO NOTHING`,
      c.call_sid, c.from_number ?? null, c.to_number ?? null, c.forwarded_from ?? null, c.caller_name ?? null,
      c.contact_id ?? null, c.disposition, c.reason ?? null, c.spam_score | 0, c.is_spam ? 1 : 0);
    return this.getCallBySid(c.call_sid);
  }
  getCallBySid(sid) { return sid ? this.get('SELECT * FROM calls WHERE call_sid = ?', sid) : null; }
  updateCall(sid, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    this.run(`UPDATE calls SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE call_sid = ?`, ...keys.map((k) => fields[k]), sid);
  }
  listCalls({ filter = 'all', limit = 100, offset = 0, q = '' } = {}) {
    const where = [];
    const params = [];
    if (filter === 'blocked') where.push(`c.disposition IN ('blocked','ditched')`);
    else if (filter === 'missed') where.push(`c.disposition IN ('missed')`);
    else if (filter === 'voicemail') where.push(`c.disposition = 'voicemail'`);
    else if (filter === 'spam') where.push('c.is_spam = 1');
    if (q) { where.push('(c.from_number LIKE ? OR c.caller_name LIKE ? OR ct.name LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    return this.all(`SELECT c.*, ct.name AS contact_name,
        (SELECT v.id FROM voicemails v WHERE v.call_sid = c.call_sid AND v.ready = 1 LIMIT 1) AS voicemail_id
      FROM calls c LEFT JOIN contacts ct ON ct.id = c.contact_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  }
  /** How many recent calls from this number never left a message (repeat hang-up callers are usually robots). */
  silentCallCount(phone, days = 30) {
    if (!phone) return 0;
    const since = new Date(Date.now() - days * 864e5).toISOString();
    return this.get(`SELECT COUNT(*) AS n FROM calls WHERE from_number = ? AND created_at >= ? AND disposition IN ('missed')`, phone, since).n;
  }

  // ---------- voicemails ----------
  upsertVoicemailFromRecording(v) {
    this.run(`INSERT INTO voicemails (recording_sid, call_sid, from_number, caller_name, contact_id, duration, is_spam, transcript_status, ready)
              VALUES (?,?,?,?,?,?,?,?,0)
              ON CONFLICT(recording_sid) DO UPDATE SET call_sid=excluded.call_sid, from_number=excluded.from_number,
                caller_name=excluded.caller_name, contact_id=excluded.contact_id, duration=excluded.duration, is_spam=excluded.is_spam,
                transcript_status=CASE WHEN voicemails.transcript_status = 'completed' THEN voicemails.transcript_status ELSE excluded.transcript_status END`,
      v.recording_sid, v.call_sid, v.from_number, v.caller_name, v.contact_id, v.duration | 0, v.is_spam ? 1 : 0, v.transcript_status);
    return this.get('SELECT * FROM voicemails WHERE recording_sid = ?', v.recording_sid);
  }
  setTranscript(recordingSid, { text, status }) {
    this.run(`INSERT INTO voicemails (recording_sid, transcript, transcript_status) VALUES (?,?,?)
              ON CONFLICT(recording_sid) DO UPDATE SET transcript = excluded.transcript, transcript_status = excluded.transcript_status`,
      recordingSid, text, status);
    return this.get('SELECT * FROM voicemails WHERE recording_sid = ?', recordingSid);
  }
  getVoicemail(id) {
    return this.get(`SELECT v.*, ct.name AS contact_name FROM voicemails v LEFT JOIN contacts ct ON ct.id = v.contact_id WHERE v.id = ?`, id);
  }
  updateVoicemail(id, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return this.getVoicemail(id);
    this.run(`UPDATE voicemails SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => fields[k]), id);
    return this.getVoicemail(id);
  }
  listVoicemails({ folder = 'inbox', q = '', limit = 100, offset = 0, unreadOnly = false, spam = null } = {}) {
    const where = ['v.ready = 1'];
    const params = [];
    if (folder !== 'all') { where.push('v.folder = ?'); params.push(folder); }
    if (unreadOnly) where.push('v.is_read = 0');
    if (spam !== null) { where.push('v.is_spam = ?'); params.push(spam ? 1 : 0); }
    if (q) {
      where.push('(v.transcript LIKE ? OR v.from_number LIKE ? OR v.caller_name LIKE ? OR ct.name LIKE ? OR v.note LIKE ?)');
      const like = `%${q}%`;
      params.push(like, `%${q.replace(/\D/g, '') || q}%`, like, like, like);
    }
    return this.all(`SELECT v.*, ct.name AS contact_name FROM voicemails v LEFT JOIN contacts ct ON ct.id = v.contact_id
      WHERE ${where.join(' AND ')} ORDER BY v.created_at DESC, v.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  }
  voicemailCounts() {
    const r = this.get(`SELECT
      SUM(folder='inbox') AS inbox, SUM(folder='inbox' AND is_read=0) AS unread,
      SUM(folder='saved') AS saved, SUM(folder='trash') AS trash FROM voicemails WHERE ready = 1`);
    return { inbox: r.inbox || 0, unread: r.unread || 0, saved: r.saved || 0, trash: r.trash || 0 };
  }

  // ---------- sms ----------
  logSms(direction, kind, number, body, status = null) {
    this.run('INSERT INTO sms_log (direction, kind, number, body, status) VALUES (?,?,?,?,?)', direction, kind, number, body, status);
  }
  lastAutoReplyAt(number) {
    const r = this.get(`SELECT created_at FROM sms_log WHERE number = ? AND kind = 'auto_reply' AND direction = 'out' ORDER BY created_at DESC LIMIT 1`, number);
    return r ? r.created_at : null;
  }
  listSms(limit = 100) { return this.all('SELECT * FROM sms_log ORDER BY created_at DESC, id DESC LIMIT ?', limit); }
}

function plain(row) { return { ...row }; }

// ---------- validation ----------
class ValidationError extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}

const CALL_ACTIONS = ['allow', 'voicemail', 'block', 'ditch'];
const ENUMS = {
  mode: ['voicemail', 'ring_first'],
  spam_action: ['ditch', 'block', 'voicemail'],
  anonymous_action: ['voicemail', 'challenge', 'ditch', 'block'],
  auto_reply_scope: ['voicemail', 'missed'],
  transcription: ['twilio', 'whisper', 'none'],
};

function validateSettings(patch) {
  if (!patch || typeof patch !== 'object') throw new ValidationError('settings must be an object');
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS)) continue; // ignore unknown keys
    const def = DEFAULT_SETTINGS[k];
    if (ENUMS[k] && !ENUMS[k].includes(v)) throw new ValidationError(`${k} must be one of ${ENUMS[k].join(', ')}`);
    if (k === 'owner_numbers') {
      if (!Array.isArray(v)) throw new ValidationError('owner_numbers must be a list');
      out[k] = [...new Set(v.map(normalizePhone).filter(Boolean))];
      continue;
    }
    if (k === 'ring_number') { out[k] = normalizePhone(v); continue; }
    if (k === 'business_hours') {
      const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const bh = {};
      for (const d of days) {
        const r = v?.[d];
        if (r == null) { bh[d] = null; continue; }
        if (!Array.isArray(r) || r.length !== 2 || !r.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) {
          throw new ValidationError(`business_hours.${d} must be ["HH:MM","HH:MM"] or null`);
        }
        bh[d] = r;
      }
      out[k] = bh;
      continue;
    }
    if (k.endsWith('_greeting_id')) {
      out[k] = v == null || v === '' ? null : Number(v);
      continue;
    }
    if (k === 'away_until') { out[k] = v ? new Date(v).toISOString() : null; continue; }
    if (k === 'timezone') {
      try { new Intl.DateTimeFormat('en-US', { timeZone: v }); } catch { throw new ValidationError('unknown timezone'); }
      out[k] = v;
      continue;
    }
    if (typeof def === 'boolean') out[k] = Boolean(v);
    else if (typeof def === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${k} must be a positive number`);
      out[k] = n;
    } else out[k] = v == null ? '' : String(v).trim();
  }
  if ('max_message_seconds' in out) out.max_message_seconds = Math.min(Math.max(out.max_message_seconds, 10), 600);
  if ('ring_timeout' in out) out.ring_timeout = Math.min(Math.max(out.ring_timeout, 5), 60);
  return out;
}

function validateContact(input) {
  const name = String(input?.name || '').trim();
  if (!name) throw new ValidationError('name is required');
  const rawPhones = Array.isArray(input.phones) ? input.phones : (input.phone ? [input.phone] : []);
  const phones = [];
  for (const p of rawPhones) {
    const phone = normalizePhone(typeof p === 'string' ? p : p?.phone);
    if (phone && !phones.some((x) => x.phone === phone)) phones.push({ phone, label: (typeof p === 'object' && p?.label) || null });
  }
  const action = input.action || null;
  if (action && !CALL_ACTIONS.includes(action)) throw new ValidationError('invalid action');
  return {
    name,
    first_name: String(input.first_name || '').trim() || name.split(/\s+/)[0],
    email: String(input.email || '').trim() || null,
    group_id: input.group_id ? Number(input.group_id) : null,
    greeting_id: input.greeting_id ? Number(input.greeting_id) : null,
    action,
    auto_reply: String(input.auto_reply || '').trim() || null,
    notes: String(input.notes || '').trim() || null,
    phones,
  };
}

function validateGroup(input) {
  const name = String(input?.name || '').trim();
  if (!name) throw new ValidationError('name is required');
  const action = input.action || null;
  if (action && !CALL_ACTIONS.includes(action)) throw new ValidationError('invalid action');
  return {
    name,
    action,
    greeting_id: input.greeting_id ? Number(input.greeting_id) : null,
    auto_reply: String(input.auto_reply || '').trim() || null,
  };
}

function validateRule(r) {
  const match_type = r.match_type === 'prefix' ? 'prefix' : 'exact';
  let pattern = String(r.pattern || '').trim();
  if (match_type === 'exact') pattern = normalizePhone(pattern);
  else {
    // Accept "876", "1876", "+1876" -> "+1876". Bare 3 digits are treated as a US/Canada area code.
    const digits = pattern.replace(/\D/g, '');
    if (pattern.startsWith('+')) pattern = '+' + digits;
    else if (digits.length === 3) pattern = '+1' + digits;
    else pattern = '+' + digits;
  }
  if (!/^\+\d{1,15}$/.test(pattern)) throw new ValidationError('invalid number or prefix');
  if (!CALL_ACTIONS.includes(r.action)) throw new ValidationError('invalid action');
  return { pattern, match_type, action: r.action, label: r.label ? String(r.label).trim() : null, source: r.source || 'manual' };
}

module.exports = { Store, DEFAULT_SETTINGS, ValidationError, CALL_ACTIONS, nowIso, validateRule };
