'use strict';
const crypto = require('node:crypto');

const COOKIE = 'mymail_session';
const SESSION_DAYS = 30;

function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(secret), salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

function verifySecret(secret, stored) {
  if (!stored) return false;
  const [saltHex, keyHex] = stored.split(':');
  const key = crypto.scryptSync(String(secret), Buffer.from(saltHex, 'hex'), 32);
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createAuth({ secret, password, secureCookies }) {
  const signer = (data) => hmac(secret, data);
  const failures = new Map(); // ip -> {count, until}

  function issueSession(res) {
    const exp = Date.now() + SESSION_DAYS * 864e5;
    const value = `${exp}.${signer(`session:${exp}`)}`;
    res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secureCookies ? '; Secure' : ''}`);
  }

  function clearSession(res) {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  function isAuthed(req) {
    const v = parseCookies(req.headers.cookie)[COOKIE];
    if (!v) return false;
    const [exp, sig] = v.split('.');
    return Number(exp) > Date.now() && safeEqual(sig, signer(`session:${exp}`));
  }

  function checkPassword(ip, attempt) {
    const f = failures.get(ip);
    if (f && f.until > Date.now()) return { ok: false, locked: true };
    const ok = Boolean(password) && safeEqual(hmac('pw', String(attempt || '')), hmac('pw', password));
    if (ok) failures.delete(ip);
    else {
      const count = (f?.count || 0) + 1;
      failures.set(ip, { count, until: count >= 5 ? Date.now() + 5 * 60_000 : 0 });
    }
    return { ok, locked: false };
  }

  /** Session required. Mutating requests also need our custom header, which blocks cross-site form posts (CSRF). */
  function requireAuth(req, res, next) {
    if (!isAuthed(req)) return res.status(401).json({ error: 'not logged in' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'mymail') {
      return res.status(403).json({ error: 'missing X-Requested-With header' });
    }
    next();
  }

  // Signed, unguessable URLs so Twilio (which has no session) can fetch greeting and message audio.
  const mediaSig = (kind, id, exp = '') => signer(`media:${kind}:${id}:${exp}`).slice(0, 32);
  function verifyMedia(kind, id, sig, exp = '') {
    if (exp && Number(exp) < Date.now()) return false;
    return Boolean(sig) && safeEqual(sig, mediaSig(kind, id, exp));
  }

  // Phone access: proves a CallSid has entered the right PIN, carried along in TwiML URLs.
  const callToken = (callSid) => signer(`call:${callSid}`).slice(0, 32);
  const verifyCallToken = (callSid, t) => Boolean(callSid && t) && safeEqual(t, callToken(callSid));

  return { issueSession, clearSession, isAuthed, checkPassword, requireAuth, mediaSig, verifyMedia, callToken, verifyCallToken };
}

module.exports = { createAuth, hashSecret, verifySecret, safeEqual, parseCookies };
