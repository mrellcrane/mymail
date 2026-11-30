'use strict';
const { normalizePhone } = require('./phone');

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

/** Contacts from a CSV export (Google Contacts, Outlook, iCloud via a converter, or a plain name,phone sheet). */
function contactsFromCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const looksLikeHeader = header.some((h) => /name|phone|mobile|email/.test(h));
  const body = looksLikeHeader ? rows.slice(1) : rows;
  const idx = (re) => header.findIndex((h) => re.test(h));
  const nameCol = looksLikeHeader ? idx(/^(name|full name|display name|file as)$/) : 0;
  const firstCol = idx(/^(first name|given name)$/);
  const lastCol = idx(/^(last name|family name|surname)$/);
  const emailCol = idx(/e-?mail( 1)?( - value| address)?$/);
  const phoneCols = looksLikeHeader
    ? header.map((h, i) => (/(phone|mobile|cell|tel)/.test(h) && !/(type|label)/.test(h) ? i : -1)).filter((i) => i >= 0)
    : [1];

  const out = [];
  for (const r of body) {
    const first = firstCol >= 0 ? r[firstCol]?.trim() : '';
    const last = lastCol >= 0 ? r[lastCol]?.trim() : '';
    const name = (nameCol >= 0 && r[nameCol]?.trim()) || [first, last].filter(Boolean).join(' ');
    const phones = phoneCols.flatMap((i) => String(r[i] || '').split(/:::|;/)).map(normalizePhone).filter(Boolean);
    if (!name || !phones.length) continue;
    out.push({ name, first_name: first || undefined, email: emailCol >= 0 ? r[emailCol]?.trim() : undefined, phones });
  }
  return out;
}

/** Contacts from a vCard (.vcf) export, e.g. iPhone or Android contacts. */
function contactsFromVcard(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = [];
  let cur = null;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper.startsWith('BEGIN:VCARD')) { cur = { name: '', first_name: '', phones: [], email: '' }; continue; }
    if (upper.startsWith('END:VCARD')) {
      if (cur && cur.phones.length) {
        if (!cur.name) cur.name = cur.first_name || cur.phones[0];
        out.push(cur);
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).split(';')[0].replace(/^item\d+\./i, '').toUpperCase();
    const value = line.slice(colon + 1).replace(/\\,/g, ',').replace(/\\;/g, ';').trim();
    if (key === 'FN') cur.name = value;
    else if (key === 'N') {
      const [last, first] = value.split(';');
      cur.first_name = first || '';
      if (!cur.name) cur.name = [first, last].filter(Boolean).join(' ');
    } else if (key === 'TEL') {
      const p = normalizePhone(value.replace(/^tel:/i, ''));
      if (p && !cur.phones.includes(p)) cur.phones.push(p);
    } else if (key === 'EMAIL' && !cur.email) cur.email = value;
  }
  return out;
}

/**
 * Block list import: one entry per line, optional label after a comma.
 * "+18005551234", "8005551234, car warranty", "+1876*" (prefix), "# comment".
 */
function rulesFromText(text, action = 'ditch') {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [num, ...rest] = line.split(',');
    const label = rest.join(',').trim() || null;
    const isPrefix = num.trim().endsWith('*');
    const pattern = num.replace(/\*/g, '').trim();
    if (!pattern.replace(/\D/g, '')) continue;
    out.push({ pattern, match_type: isPrefix ? 'prefix' : 'exact', action, label, source: 'import' });
  }
  return out;
}

function contactsToCsv(contacts, groupsById = new Map()) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Name', 'First Name', 'Phone 1', 'Phone 2', 'Phone 3', 'Email', 'Group', 'Notes'].join(',')];
  for (const c of contacts) {
    const p = c.phones.map((x) => x.phone);
    lines.push([c.name, c.first_name, p[0], p[1], p[2], c.email, groupsById.get(c.group_id)?.name, c.notes].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}

module.exports = { parseCsv, contactsFromCsv, contactsFromVcard, rulesFromText, contactsToCsv };
