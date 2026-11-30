'use strict';

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** el('Say', {voice: 'x'}, 'hello') -> <Say voice="x">hello</Say>. Children may be strings (escaped) or el() output. */
function el(name, attrs = {}, ...children) {
  const a = Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const body = children.flat().filter((c) => c !== null && c !== undefined && c !== false)
    .map((c) => (c instanceof Raw ? c.xml : esc(c))).join('');
  return new Raw(body ? `<${name}${a}>${body}</${name}>` : `<${name}${a}/>`);
}

class Raw {
  constructor(xml) { this.xml = xml; }
  toString() { return this.xml; }
}

function response(...children) {
  const inner = children.flat().filter(Boolean).map((c) => (c instanceof Raw ? c.xml : esc(c))).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}

module.exports = { el, response, esc, Raw };
