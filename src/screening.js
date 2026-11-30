'use strict';
const { isAnonymous, isInvalidNanp, isTollFree, sameNpaNxx, normalizePhone } = require('./phone');

const SPAMMY_CNAM = /(spam|scam|fraud|telemarket|robocall|suspected|potential)/i;

/** Find the most specific matching rule: exact beats prefix, longer prefix beats shorter. */
function matchRule(rules, phone) {
  if (!phone) return null;
  let best = null;
  for (const r of rules) {
    if (r.match_type === 'exact' && r.pattern === phone) return r;
    if (r.match_type === 'prefix' && phone.startsWith(r.pattern)) {
      if (!best || r.pattern.length > best.pattern.length) best = r;
    }
  }
  return best;
}

/**
 * Pull a verdict out of Twilio Marketplace add-on results if any are installed
 * (Nomorobo Spam Score, Marchex Clean Call, etc). Twilio passes them as an "AddOns" JSON param.
 */
function parseAddOns(raw) {
  if (!raw) return { spam: false, details: [] };
  let data;
  try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { spam: false, details: [] }; }
  const results = data?.results || {};
  const details = [];
  let spam = false;
  for (const [name, r] of Object.entries(results)) {
    if (r?.status !== 'successful') continue;
    const res = r.result || {};
    if (typeof res.score === 'number' && res.score >= 1) { spam = true; details.push(`${name} score ${res.score}`); }
    const rec = res.result?.recommendation || res.recommendation;
    if (rec && /block/i.test(rec)) { spam = true; details.push(`${name} says ${rec}`); }
    if (res.reputation_level && Number(res.reputation_level) >= 3) { spam = true; details.push(`${name} reputation ${res.reputation_level}`); }
  }
  return { spam, details };
}

/**
 * Score how likely an unknown caller is a robocaller. Returns { score, reasons }.
 */
function spamScore({ from, callerName, stirVerstat, addOns, ownNumbers = [], silentCalls = 0, settings }) {
  let score = 0;
  const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };

  const ao = parseAddOns(addOns);
  if (ao.spam) add(100, ao.details.join('; ') || 'spam database match');

  if (callerName && SPAMMY_CNAM.test(callerName)) add(80, `carrier labeled caller "${callerName}"`);

  if (isInvalidNanp(from)) add(70, 'impossible phone number');

  if (settings.use_stir_shaken && stirVerstat) {
    if (/Failed/i.test(stirVerstat)) add(45, 'caller ID failed STIR/SHAKEN verification');
    else if (/No-TN-Validation/i.test(stirVerstat)) add(10, 'caller ID not verified');
    else if (/Passed-C$/i.test(stirVerstat)) add(10, 'caller ID only gateway-attested');
  }

  if (settings.neighbor_spoof_detection && ownNumbers.some((n) => sameNpaNxx(from, n))) {
    add(40, 'neighbor spoofing (same area code and prefix as you)');
  }

  if (isTollFree(from)) add(10, 'toll-free caller');

  if (silentCalls >= 3) add(30, `${silentCalls} recent calls with no message`);
  else if (silentCalls >= 1) add(10, 'called before without leaving a message');

  return { score: Math.min(score, 100), reasons };
}

/**
 * Decide what to do with an incoming call.
 * Returns { action: 'allow'|'voicemail'|'block'|'ditch'|'challenge', reason, score, isSpam, rule }
 *   allow     -> normal handling (ring you if ring_first, otherwise voicemail)
 *   voicemail -> straight to voicemail, never ring
 *   block     -> reject with a busy signal
 *   ditch     -> play "number not in service" tones so robodialers drop you from their list
 *   challenge -> make the caller press a digit before continuing
 */
function screenCall({ from, contact, group, rules, settings, callerName, stirVerstat, addOns, ownNumbers, silentCalls }) {
  const phone = normalizePhone(from);

  // 1. Contacts are trusted unless you've told us otherwise.
  if (contact) {
    const action = contact.action || group?.action || 'allow';
    const who = contact.action ? 'contact setting' : group?.action ? `group "${group.name}"` : 'in your contacts';
    return { action, reason: who, score: 0, isSpam: false, rule: null };
  }

  // 2. Your own block/allow rules.
  const rule = matchRule(rules, phone);
  if (rule) {
    const label = rule.label ? ` (${rule.label})` : '';
    const what = rule.match_type === 'prefix' ? `prefix ${rule.pattern}` : 'number';
    return {
      action: rule.action,
      reason: `${rule.action === 'allow' ? 'allowed' : 'blocked'} ${what}${label}`,
      score: rule.action === 'allow' ? 0 : 100,
      isSpam: rule.action === 'block' || rule.action === 'ditch',
      rule,
    };
  }

  // 3. Withheld caller ID.
  if (isAnonymous(from)) {
    const a = settings.anonymous_action;
    return { action: a, reason: 'caller ID withheld', score: 0, isSpam: a === 'block' || a === 'ditch', rule: null };
  }

  // 4. Robocall heuristics.
  const { score, reasons } = spamScore({ from: phone, callerName, stirVerstat, addOns, ownNumbers, silentCalls, settings });
  if (score >= settings.spam_threshold) {
    return { action: settings.spam_action, reason: `likely spam: ${reasons.join('; ')}`, score, isSpam: true, rule: null };
  }

  // 5. Optional "press N to reach me" filter for everyone not in contacts.
  if (settings.screen_unknown) {
    return { action: 'challenge', reason: reasons.length ? `unknown caller (${reasons.join('; ')})` : 'unknown caller', score, isSpam: false, rule: null };
  }

  return { action: 'allow', reason: reasons.length ? reasons.join('; ') : '', score, isSpam: false, rule: null };
}

module.exports = { screenCall, spamScore, matchRule, parseAddOns };
