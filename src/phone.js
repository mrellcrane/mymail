'use strict';

// Numbers Twilio (and carriers) use when the caller withheld caller ID.
const ANONYMOUS_NUMBERS = new Set([
  '+266696687', '+7378742833', '+2562533', '+8656696', '+86282452253',
]);
const ANONYMOUS_WORDS = /^(anonymous|restricted|unknown|private|unavailable|blocked|no caller id)$/i;

function isAnonymous(raw) {
  if (raw == null) return true;
  const s = String(raw).trim();
  if (!s || ANONYMOUS_WORDS.test(s)) return true;
  const n = normalizePhone(s);
  return !n || ANONYMOUS_NUMBERS.has(n);
}

/**
 * Normalize to E.164. Assumes North America for bare 10 digit numbers.
 * Returns '' for blank / withheld numbers.
 */
function normalizePhone(input) {
  if (input == null) return '';
  const s = String(input).trim();
  if (!s || ANONYMOUS_WORDS.test(s)) return '';
  const digits = s.replace(/\D/g, '');
  if (!digits) return '';
  if (s.startsWith('+')) return '+' + digits;
  if (s.startsWith('011')) return '+' + digits.slice(3);
  if (s.startsWith('00')) return '+' + digits.slice(2);
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits[0] === '1') return '+' + digits;
  return '+' + digits;
}

function isNanp(e164) {
  return /^\+1\d{10}$/.test(e164 || '');
}

function formatPhone(e164) {
  if (!e164) return 'Unknown caller';
  if (isNanp(e164)) {
    const d = e164.slice(2);
    return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  }
  return e164;
}

/** Spoken form for TTS: "5 5 5, 1 2 3, 4 5 6 7" */
function speakPhone(e164) {
  if (!e164) return 'an unknown number';
  const d = isNanp(e164) ? e164.slice(2) : e164.replace(/\D/g, '');
  const groups = isNanp(e164) ? [d.slice(0, 3), d.slice(3, 6), d.slice(6)] : [d];
  return groups.map((g) => g.split('').join(' ')).join(', ');
}

/** Looks like a structurally impossible North American number (a common spoofing tell). */
function isInvalidNanp(e164) {
  if (!isNanp(e164)) return false;
  const d = e164.slice(2);
  const npa = d.slice(0, 3);
  const nxx = d.slice(3, 6);
  return /^[01]/.test(npa) || /^[01]/.test(nxx) || /^\d11$/.test(npa);
}

const TOLL_FREE = new Set(['800', '833', '844', '855', '866', '877', '888']);
function isTollFree(e164) {
  return isNanp(e164) && TOLL_FREE.has(e164.slice(2, 5));
}

/** Same area code + exchange: the classic "neighbor spoofing" robocall trick. */
function sameNpaNxx(a, b) {
  return isNanp(a) && isNanp(b) && a.slice(0, 8) === b.slice(0, 8) && a !== b;
}

module.exports = {
  normalizePhone, formatPhone, speakPhone, isAnonymous, isNanp, isInvalidNanp, isTollFree, sameNpaNxx,
};
