'use strict';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Local weekday + minutes since midnight in the given IANA timezone. */
function localTime(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  const day = get('weekday').slice(0, 3).toLowerCase();
  return { day, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function isBusinessHours(settings, now = new Date()) {
  const { day, minutes } = localTime(now, settings.timezone || 'UTC');
  const range = settings.business_hours?.[day];
  if (!range) return false;
  const start = toMinutes(range[0]);
  const end = toMinutes(range[1]);
  if (end <= start) return minutes >= start || minutes < end; // overnight hours
  return minutes >= start && minutes < end;
}

function isAway(settings, now = new Date()) {
  if (!settings.away_enabled) return false;
  if (settings.away_until && new Date(settings.away_until) <= now) return false;
  return true;
}

/**
 * Pick the greeting for this caller. Priority:
 * away > contact > group > after-hours > default > built-in.
 * Returns { greeting: row|null, source }.
 */
function chooseGreeting({ contact, group, settings, getGreeting, now = new Date() }) {
  const pick = (id, source) => {
    const g = id ? getGreeting(id) : null;
    return g ? { greeting: g, source } : null;
  };
  if (isAway(settings, now)) {
    const r = pick(settings.away_greeting_id, 'away');
    if (r) return r;
  }
  return (
    pick(contact?.greeting_id, 'contact') ||
    pick(group?.greeting_id, 'group') ||
    (settings.business_hours_enabled && !isBusinessHours(settings, now) ? pick(settings.after_hours_greeting_id, 'after_hours') : null) ||
    pick(settings.default_greeting_id, 'default') ||
    { greeting: null, source: 'builtin' }
  );
}

/** Fill {caller}, {name}, {owner} placeholders in text-to-speech greetings. */
function renderTemplate(text, { callerFirstName, ownerName }) {
  return String(text || '')
    .replace(/\{(caller|first_name)\}/gi, callerFirstName || 'there')
    .replace(/\{(owner|name|my_name)\}/gi, ownerName || 'me')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function builtinGreetingText(ownerName) {
  return ownerName
    ? `Hi, you've reached ${ownerName}. I can't take your call right now. Please leave a message after the tone.`
    : `The person you are calling is not available. Please leave a message after the tone.`;
}

module.exports = { chooseGreeting, isBusinessHours, isAway, renderTemplate, builtinGreetingText, localTime, DAYS };
