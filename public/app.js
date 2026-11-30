/* MyMail web app. Plain JS, no build step. */
'use strict';

// ---------- tiny DOM helpers ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  back: '<polyline points="15 18 9 12 15 6"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  missed: '<line x1="23" y1="1" x2="17" y2="7"/><line x1="17" y1="1" x2="23" y2="7"/><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  voicemail: '<circle cx="5.5" cy="11.5" r="4.5"/><circle cx="18.5" cy="11.5" r="4.5"/><line x1="5.5" y1="16" x2="18.5" y2="16"/>',
  msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.style.display = 'contents';
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return span.firstChild;
}

/** Element.append() prints null/false as text; this skips them. */
function append(el, ...kids) { el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)); }

// ---------- formatting ----------
function fmtPhone(e164) {
  if (!e164) return 'Unknown caller';
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
function fmtDur(s) { s = Number(s) || 0; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function fmtWhen(iso) {
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return time;
  if (days === 1) return `Yesterday`;
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
function fmtFull(iso) { return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
function whoOf(x) { return x.contact_name || (x.caller_name && !/^wireless caller$/i.test(x.caller_name) ? x.caller_name : null) || fmtPhone(x.from_number); }
function initials(name) {
  if (!name || name.startsWith('(') || name.startsWith('+') || name === 'Unknown caller') return null;
  return name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}
function avatar(x, extra = '') {
  const ini = initials(whoOf(x));
  return h('div', { class: `avatar ${extra}` }, ini || icon(extra === 'blocked' ? 'ban' : 'phone'));
}

// ---------- API ----------
async function api(method, path, body, { raw = false } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'X-Requested-With': 'mymail', ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (res.status === 401 && path !== '/api/login') { renderLogin(); throw new Error('Please log in'); }
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

function toast(msg, kind = '') {
  const t = h('div', { class: `toast ${kind}` }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 5000 : 2500);
}
async function attempt(fn, ok) {
  try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, 'error'); return undefined; }
}

function modal(title, content, buttons = [], { onClose } = {}) {
  let closed = false;
  const close = () => { if (closed) return; closed = true; overlay.remove(); onClose && onClose(); };
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title), content,
      h('div', { class: 'foot' },
        h('button', { class: 'btn', onclick: close }, buttons.length ? 'Cancel' : 'Close'),
        buttons.map((b) => h('button', { class: `btn ${b.class || 'primary'}`, onclick: async () => { if ((await b.onclick()) !== false) close(); } }, b.label)))));
  document.body.append(overlay);
  const first = overlay.querySelector('input:not([type=checkbox]):not([readonly]), select, textarea');
  if (first) first.focus();
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return { close };
}

function confirmDialog(title, text, label = 'Delete') {
  return new Promise((resolve) => {
    modal(title, h('p', {}, text), [{ label, onclick: () => resolve(true) }], { onClose: () => resolve(false) });
  });
}

// ---------- form helpers ----------
function field(label, input, help) {
  return h('label', { class: 'field' }, h('span', {}, label), input, help ? h('div', { class: 'help' }, help) : null);
}
function toggle(label, checked, onchange, help) {
  const input = h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) });
  return h('label', { class: 'toggle' }, input, h('span', { class: 'track' }),
    h('div', {}, h('div', { class: 'label' }, label), help ? h('div', { class: 'help', style: { marginTop: '0' } }, help) : null));
}
function select(options, value, onchange) {
  return h('select', { onchange: (e) => onchange(e.target.value) },
    options.map(([v, l]) => h('option', { value: v ?? '', selected: String(v ?? '') === String(value ?? '') }, l)));
}

const ACTION_LABELS = {
  allow: 'Always let through',
  voicemail: 'Send straight to voicemail',
  block: 'Block (busy signal)',
  ditch: 'Ditch ("number not in service")',
};
const DISPOSITIONS = {
  voicemail: ['Voicemail', 'accent'], missed: ['Missed', ''], answered: ['Answered', 'ok'], blocked: ['Blocked', 'danger'],
  ditched: ['Ditched', 'danger'], incoming: ['In progress', ''], challenged: ['Screening', ''], owner: ['You (phone access)', ''],
};

// ---------- app state ----------
const state = { settings: null, greetings: null, groups: null, counts: { unread: 0 }, lastVoicemailIds: null };

async function loadSettings(force = false) {
  if (!state.settings || force) state.settings = await api('GET', '/api/settings');
  return state.settings;
}
async function saveSettings(patch, msg = 'Saved') {
  const s = await attempt(() => api('PUT', '/api/settings', patch), msg);
  if (s) state.settings = s;
  return s;
}
async function loadGreetings() { state.greetings = (await api('GET', '/api/greetings')).items; return state.greetings; }
async function loadGroups() { state.groups = (await api('GET', '/api/groups')).items; return state.groups; }

// ---------- shell ----------
const NAV = [
  ['inbox', 'Voicemail', 'inbox'],
  ['calls', 'Calls', 'phone'],
  ['contacts', 'Contacts', 'users'],
  ['greetings', 'Greetings', 'mic'],
  ['blocking', 'Blocking', 'shield'],
  ['settings', 'Settings', 'gear'],
];

function renderShell(active) {
  const app = document.getElementById('app');
  let main = document.querySelector('main');
  if (!main || !document.querySelector('.shell')) {
    app.replaceChildren(h('div', { class: 'shell' },
      h('nav', { class: 'nav' },
        h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), 'MyMail'),
        NAV.map(([id, label, ic]) => h('a', { href: `#/${id}`, 'data-nav': id }, icon(ic), h('span', {}, label), id === 'inbox' ? h('span', { class: 'badge hidden', id: 'unread-badge' }) : null)),
        h('div', { class: 'foot' }, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await api('POST', '/api/logout'); renderLogin(); } }, 'Log out'))),
      h('main', {})));
    main = document.querySelector('main');
  }
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === active));
  main.replaceChildren();
  window.scrollTo(0, 0);
  return main;
}

function setUnread(n) {
  state.counts.unread = n;
  const b = document.getElementById('unread-badge');
  if (b) { b.textContent = n; b.classList.toggle('hidden', !n); }
  document.title = n ? `(${n}) MyMail` : 'MyMail';
}

function renderLogin() {
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const err = h('div', { class: 'help', style: { color: 'var(--danger)' } });
  const submit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/login', { password: pw.value }); route(); } catch (x) { err.textContent = x.message; }
  };
  document.getElementById('app').replaceChildren(h('div', { class: 'login' },
    h('form', { class: 'card stack', onsubmit: submit },
      h('img', { src: '/icon.svg', alt: '' }), h('h1', {}, 'MyMail'), h('p', { class: 'muted' }, 'Your voicemail, on your own server.'),
      pw, err, h('button', { class: 'btn primary', type: 'submit', style: { width: '100%' } }, 'Log in'))));
  pw.focus();
}

// ---------- voicemail inbox ----------
async function viewInbox(params) {
  const main = renderShell('inbox');
  const folder = params.get('folder') || 'inbox';
  const q = params.get('q') || '';
  const [data, summary] = await Promise.all([
    api('GET', `/api/voicemails?folder=${folder}&q=${encodeURIComponent(q)}`),
    api('GET', '/api/summary'),
  ]);
  setUnread(data.counts.unread);
  state.lastVoicemailIds = new Set(data.items.map((v) => v.id));

  const search = h('input', { type: 'search', placeholder: 'Search messages, names, numbers', value: q });
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { location.hash = `#/inbox?folder=${folder}&q=${encodeURIComponent(search.value)}`; }, 350); });

  const tabs = [['inbox', `Inbox${data.counts.unread ? ` (${data.counts.unread})` : ''}`], ['saved', 'Saved'], ['trash', 'Trash']];
  append(main, 
    h('div', { class: 'page-head' }, h('h1', {}, 'Voicemail'), h('div', { class: 'spacer' }),
      folder === 'trash' && data.items.length ? h('button', { class: 'btn danger small', onclick: async () => {
        if (await confirmDialog('Empty trash?', 'These messages will be permanently deleted.', 'Empty trash')) { await attempt(() => api('POST', '/api/trash/empty'), 'Trash emptied'); route(); }
      } }, 'Empty trash') : null),
    setupChecklist(summary.setup),
    h('div', { class: 'row wrap', style: { marginBottom: '12px' } },
      h('div', { class: 'chips' }, tabs.map(([f, l]) => h('a', { class: `chip ${f === folder ? 'active' : ''}`, href: `#/inbox?folder=${f}` }, l))),
      h('div', { class: 'spacer' }), h('div', { style: { flex: '1 1 240px' } }, search)),
  );

  if (!data.items.length) {
    append(main, h('div', { class: 'card empty' }, icon('voicemail'), h('p', {}, q ? 'No messages match that search.' : folder === 'inbox' ? 'No voicemail yet.' : `Nothing in ${folder}.`)));
    return;
  }
  append(main, h('div', { class: 'card flush' }, h('ul', { class: 'list' }, data.items.map((vm) =>
    h('li', {}, h('a', { class: `item ${vm.is_read ? '' : 'unread'}`, href: `#/voicemail/${vm.id}` },
      h('span', { class: `dot ${vm.is_read ? 'off' : ''}` }),
      avatar(vm, vm.is_spam ? 'spam' : ''),
      h('div', { class: 'body' },
        h('div', { class: 'who' }, whoOf(vm), vm.is_spam ? h('span', { class: 'tag warn', style: { marginLeft: '8px' } }, 'Likely spam') : null),
        h('div', { class: 'snippet' }, vm.transcript || (vm.transcript_status === 'pending' ? 'Transcribing…' : 'No transcript')),
        vm.note ? h('div', { class: 'small', style: { marginTop: '4px' } }, '📝 ', vm.note) : null),
      h('div', { class: 'meta' }, fmtWhen(vm.created_at), h('br'), fmtDur(vm.duration))))))));
}

function setupChecklist(s) {
  const steps = [
    [s.twilio, 'Add your Twilio credentials to the server .env file', '#/settings'],
    [!s.publicUrlLooksLocal, 'Deploy somewhere public and set PUBLIC_BASE_URL', '#/settings'],
    [s.ownerNumber, 'Add your cell number', '#/settings'],
    [s.greeting, 'Set up a greeting', '#/greetings'],
    [s.pin, 'Set a phone access PIN (to check messages by phone)', '#/settings'],
  ];
  if (steps.every(([done]) => done)) return null;
  const dismissed = localStorageGet('setup-dismissed');
  if (dismissed) return null;
  return h('div', { class: 'card setup', style: { marginBottom: '16px' } },
    h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Finish setting up'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn ghost small', onclick: (e) => { localStorageSet('setup-dismissed', '1'); e.target.closest('.card').remove(); } }, 'Hide')),
    h('ul', {}, steps.map(([done, text, href]) => h('li', {}, done ? '✅ ' : '⬜ ', done ? h('span', { class: 'muted' }, text) : h('a', { href }, text)))),
    h('p', { class: 'small muted', style: { margin: '8px 0 0' } }, 'Last step: turn on call forwarding from your carrier. Settings has the exact codes.'));
}

function localStorageGet(k) { try { return localStorage.getItem(`mymail:${k}`); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(`mymail:${k}`, v); } catch { /* private mode */ } }

// ---------- voicemail detail ----------
async function viewVoicemail(id) {
  const main = renderShell('inbox');
  let vm = await api('GET', `/api/voicemails/${id}`);
  const settings = await loadSettings();
  if (!vm.is_read) { await api('PATCH', `/api/voicemails/${id}`, { is_read: true }); setUnread(Math.max(0, state.counts.unread - 1)); }

  const move = async (folder, msg) => { await attempt(() => api('PATCH', `/api/voicemails/${id}`, { folder }), msg); location.hash = `#/inbox?folder=${vm.folder}`; };
  const audio = vm.audio_url ? h('audio', { controls: true, preload: 'metadata', src: vm.audio_url }) : h('p', { class: 'muted' }, 'Audio is still downloading.');
  const speeds = [1, 1.25, 1.5, 2];
  const speedBtn = h('button', { class: 'btn small', onclick: () => {
    const next = speeds[(speeds.indexOf(audio.playbackRate) + 1) % speeds.length] || 1;
    audio.playbackRate = next; speedBtn.textContent = `${next}×`; localStorageSet('speed', String(next));
  } }, '1×');
  const saved = Number(localStorageGet('speed'));
  if (saved && audio.tagName === 'AUDIO') { audio.playbackRate = saved; speedBtn.textContent = `${saved}×`; audio.addEventListener('loadedmetadata', () => { audio.playbackRate = saved; }); }

  const callable = vm.from_number && !/^\+?$/.test(vm.from_number);
  const transcriptBox = h('div', { class: 'transcript' }, vm.transcript || (vm.transcript_status === 'pending' ? 'Transcribing…' : 'No transcript available.'));

  append(main, 
    h('div', { class: 'page-head' },
      h('a', { class: 'btn ghost', href: `#/inbox?folder=${vm.folder}` }, icon('back'), 'Back'),
      h('div', { class: 'spacer' }),
      h('span', { class: 'tag' }, vm.folder === 'inbox' ? 'Inbox' : vm.folder === 'saved' ? 'Saved' : 'Trash')),
    h('div', { class: 'card stack' },
      h('div', { class: 'row' }, avatar(vm, vm.is_spam ? 'spam' : ''),
        h('div', {}, h('h1', {}, whoOf(vm)),
          h('div', { class: 'muted' }, vm.contact_name || vm.caller_name ? `${fmtPhone(vm.from_number)} · ` : '', fmtFull(vm.created_at), ' · ', fmtDur(vm.duration)))),
      vm.is_spam ? h('div', { class: 'tag warn' }, 'Flagged as likely spam') : null,
      h('div', { class: 'player' }, audio, vm.audio_url ? h('div', { class: 'row' }, speedBtn,
        h('a', { class: 'btn small', href: `${vm.audio_url}?download=1` }, 'Download')) : null),
      transcriptBox,
      vm.transcript_status === 'failed' || vm.transcript_status === 'none' ? h('button', { class: 'btn small', onclick: async () => {
        transcriptBox.textContent = 'Transcribing…';
        const r = await attempt(() => api('POST', `/api/voicemails/${id}/transcribe`));
        transcriptBox.textContent = r?.transcript || 'Transcription failed.';
      } }, 'Transcribe with Whisper') : null,
      h('div', { class: 'actions' },
        callable ? h('a', { class: 'btn primary', href: `tel:${vm.from_number}` }, icon('phone'), 'Call back') : null,
        callable ? h('a', { class: 'btn', href: `sms:${vm.from_number}` }, icon('msg'), 'Text') : null,
        vm.folder !== 'saved' ? h('button', { class: 'btn', onclick: () => move('saved', 'Saved') }, 'Save') : null,
        vm.folder !== 'inbox' ? h('button', { class: 'btn', onclick: () => move('inbox', 'Moved to inbox') }, 'Move to inbox') : null,
        vm.folder !== 'trash' ? h('button', { class: 'btn danger', onclick: () => move('trash', 'Moved to trash') }, 'Delete') : null,
        vm.folder === 'trash' ? h('button', { class: 'btn danger', onclick: async () => {
          if (await confirmDialog('Delete forever?', 'This cannot be undone.')) { await attempt(() => api('DELETE', `/api/voicemails/${id}`), 'Deleted'); location.hash = '#/inbox?folder=trash'; }
        } }, 'Delete forever') : null,
        h('button', { class: 'btn', onclick: async () => { await api('PATCH', `/api/voicemails/${id}`, { is_read: false }); location.hash = `#/inbox?folder=${vm.folder}`; } }, 'Mark unread'),
      ),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => shareDialog(vm) }, 'Share link'),
        h('button', { class: 'btn', onclick: () => forwardDialog(vm) }, 'Forward by email'),
        callable && !vm.contact_id ? h('button', { class: 'btn', onclick: () => contactDialog({ name: vm.caller_name || '', phones: [{ phone: vm.from_number }] }, () => viewVoicemail(id)) }, 'Add to contacts') : null,
        callable ? h('button', { class: 'btn', onclick: () => blockDialog(vm.from_number, whoOf(vm), () => viewVoicemail(id)) }, icon('ban'), 'Block…') : null,
        vm.is_spam ? h('button', { class: 'btn', onclick: async () => { vm = await api('PATCH', `/api/voicemails/${id}`, { is_spam: false }); viewVoicemail(id); } }, 'Not spam') : null),
      noteEditor(vm)),
    vm.history.length ? h('div', { class: 'card' }, h('h2', {}, 'Earlier messages from this caller'),
      h('ul', { class: 'list' }, vm.history.map((x) => h('li', {}, h('a', { class: 'item', href: `#/voicemail/${x.id}` },
        h('div', { class: 'body' }, fmtFull(x.created_at)), h('div', { class: 'meta' }, fmtDur(x.duration))))))) : null,
  );
  void settings;
}

function noteEditor(vm) {
  const ta = h('textarea', { placeholder: 'Private note (searchable)', rows: 2 }, vm.note || '');
  ta.addEventListener('change', () => attempt(() => api('PATCH', `/api/voicemails/${vm.id}`, { note: ta.value }), 'Note saved'));
  return field('Note', ta);
}

function shareDialog(vm) {
  const days = select([[1, '1 day'], [7, '7 days'], [30, '30 days'], [90, '90 days']], 7, () => {});
  const out = h('input', { type: 'text', readOnly: true, placeholder: 'Link appears here' });
  modal('Share this voicemail', h('div', { class: 'stack' },
    h('p', { class: 'muted' }, 'Anyone with the link can listen until it expires. Deleting the message also kills the link.'),
    field('Link works for', days), out), [{
    label: 'Create link', onclick: async () => {
      const r = await attempt(() => api('POST', `/api/voicemails/${vm.id}/share`, { days: Number(days.value) }));
      if (!r) return false;
      out.value = r.url; out.select();
      try {
        if (navigator.share) await navigator.share({ title: 'Voicemail', url: r.url });
        else { await navigator.clipboard.writeText(r.url); toast('Link copied'); }
      } catch { /* user cancelled share sheet */ }
      return false;
    },
  }]);
}

function forwardDialog(vm) {
  const email = h('input', { type: 'email', placeholder: 'name@example.com' });
  const note = h('textarea', { placeholder: 'Optional message', rows: 3 });
  modal('Forward by email', h('div', { class: 'stack' }, field('To', email), field('Message', note),
    h('p', { class: 'help' }, 'Sends the audio file and transcript.')), [{
    label: 'Send', onclick: async () => (await attempt(() => api('POST', `/api/voicemails/${vm.id}/forward`, { email: email.value, note: note.value }), 'Sent')) ? true : false,
  }]);
}

function blockDialog(number, who, done) {
  let action = 'ditch';
  modal(`Block ${who}?`, h('div', { class: 'stack' },
    h('p', { class: 'muted' }, fmtPhone(number)),
    field('What should callers from this number get?', select(Object.entries(ACTION_LABELS).filter(([k]) => k !== 'allow'), action, (v) => { action = v; }),
      '"Ditch" plays the disconnected-number tones, which gets robocallers to drop you from their lists.')), [{
    label: 'Block', onclick: async () => { await attempt(() => api('POST', '/api/numbers/action', { number, action }), 'Blocked'); done && done(); },
  }]);
}

// ---------- calls ----------
async function viewCalls(params) {
  const main = renderShell('calls');
  const filter = params.get('filter') || 'all';
  const chips = [['all', 'All'], ['missed', 'Missed'], ['voicemail', 'Voicemail'], ['blocked', 'Blocked'], ['spam', 'Spam'], ['texts', 'Texts']];
  append(main, h('div', { class: 'page-head' }, h('h1', {}, 'Calls')),
    h('div', { class: 'chips', style: { marginBottom: '12px' } }, chips.map(([f, l]) => h('a', { class: `chip ${f === filter ? 'active' : ''}`, href: `#/calls?filter=${f}` }, l))));

  if (filter === 'texts') {
    const { items } = await api('GET', '/api/sms');
    append(main, items.length ? h('div', { class: 'card flush' }, h('ul', { class: 'list' }, items.map((m) => h('li', { class: 'item', style: { cursor: 'default' } },
      h('div', { class: 'avatar' }, icon('msg')),
      h('div', { class: 'body' }, h('div', { class: 'who' }, m.direction === 'in' ? `From ${m.number_display}` : `To ${m.number_display}`,
        ' ', h('span', { class: 'tag' }, m.kind === 'auto_reply' ? 'Auto-reply' : m.kind === 'notify' ? 'Alert to you' : 'Received')),
      h('div', { class: 'snippet' }, m.body), m.status && m.status.startsWith('failed') ? h('div', { class: 'small', style: { color: 'var(--danger)' } }, m.status) : null),
      h('div', { class: 'meta' }, fmtWhen(m.created_at)))))) : h('div', { class: 'card empty' }, 'No texts yet. Auto-replies and texts to your MyMail number show up here.'));
    return;
  }

  const { items } = await api('GET', `/api/calls?filter=${filter}`);
  if (!items.length) { append(main, h('div', { class: 'card empty' }, icon('phone'), h('p', {}, 'No calls here yet.'))); return; }
  append(main, h('div', { class: 'card flush' }, h('ul', { class: 'list' }, items.map((c) => {
    const [label, kind] = DISPOSITIONS[c.disposition] || [c.disposition, ''];
    const blocked = c.disposition === 'blocked' || c.disposition === 'ditched';
    return h('li', { class: 'item', style: { cursor: c.voicemail_id ? 'pointer' : 'default' }, onclick: (e) => { if (c.voicemail_id && !e.target.closest('button')) location.hash = `#/voicemail/${c.voicemail_id}`; } },
      avatar(c, blocked ? 'blocked' : c.is_spam ? 'spam' : ''),
      h('div', { class: 'body' },
        h('div', { class: 'who' }, whoOf(c)),
        h('div', { class: 'row wrap small', style: { marginTop: '2px' } }, h('span', { class: `tag ${kind}` }, label),
          c.is_spam && !blocked ? h('span', { class: 'tag warn' }, 'Spam') : null,
          c.reason ? h('span', { class: 'muted' }, c.reason) : null),
        h('div', { class: 'row wrap', style: { marginTop: '8px' } },
          c.from_number && !c.contact_id ? h('button', { class: 'btn small', onclick: () => contactDialog({ name: c.caller_name || '', phones: [{ phone: c.from_number }] }, () => route()) }, 'Add contact') : null,
          c.from_number && !blocked ? h('button', { class: 'btn small', onclick: () => blockDialog(c.from_number, whoOf(c), () => route()) }, 'Block') : null,
          c.from_number && blocked ? h('button', { class: 'btn small', onclick: async () => {
            // Blocked by your own exact-number rule: just remove it. Blocked by a prefix or by spam detection: add an allow rule.
            const action = /^blocked number/.test(c.reason || '') ? 'clear' : 'allow';
            await attempt(() => api('POST', '/api/numbers/action', { number: c.from_number, action }), 'Unblocked'); route();
          } }, 'Unblock') : null,
          c.from_number ? h('a', { class: 'btn small', href: `tel:${c.from_number}` }, 'Call') : null)),
      h('div', { class: 'meta' }, fmtWhen(c.created_at), c.voicemail_id ? h('div', {}, icon('voicemail')) : null));
  }))));
}

// ---------- contacts ----------
async function viewContacts(params) {
  const main = renderShell('contacts');
  const q = params.get('q') || '';
  const group = params.get('group') || '';
  const [{ items }, groups] = await Promise.all([
    api('GET', `/api/contacts?q=${encodeURIComponent(q)}${group ? `&group=${group}` : ''}`), loadGroups(), loadGreetings(),
  ]);
  const search = h('input', { type: 'search', placeholder: 'Search contacts', value: q });
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { location.hash = `#/contacts?q=${encodeURIComponent(search.value)}${group ? `&group=${group}` : ''}`; }, 350); });
  const fileInput = h('input', { type: 'file', accept: '.csv,.vcf,text/csv,text/vcard', class: 'hidden', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = await attempt(() => api('POST', `/api/contacts/import${group ? `?group=${group}` : ''}`, f, { raw: true }));
    if (r) { toast(`Imported ${r.created} new, merged ${r.merged} of ${r.found} found`); route(); }
  } });

  append(main, 
    h('div', { class: 'page-head' }, h('h1', {}, 'Contacts'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => fileInput.click() }, 'Import'), fileInput,
      h('a', { class: 'btn', href: '/api/contacts/export.csv' }, 'Export'),
      h('button', { class: 'btn primary', onclick: () => contactDialog({ group_id: group || null }, route) }, 'Add contact')),
    h('p', { class: 'muted small', style: { marginTop: '-8px' } }, 'Contacts always get through spam filtering, hear "Hi, (name)" before your greeting, and can have their own greeting. Import a .vcf (iPhone: Contacts app → select all → Export) or a Google Contacts CSV.'),
    h('div', { class: 'row wrap', style: { marginBottom: '12px' } },
      h('div', { class: 'chips' },
        h('a', { class: `chip ${!group ? 'active' : ''}`, href: '#/contacts' }, 'Everyone'),
        groups.map((g) => h('a', { class: `chip ${String(g.id) === group ? 'active' : ''}`, href: `#/contacts?group=${g.id}` }, `${g.name} (${g.contact_count})`)),
        h('button', { class: 'chip', onclick: () => groupDialog({}, route) }, '+ Group')),
      h('div', { class: 'spacer' }), h('div', { style: { flex: '1 1 220px' } }, search)),
  );
  if (group) {
    const g = groups.find((x) => String(x.id) === group);
    if (g) append(main, h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'row wrap' },
      h('div', {}, h('b', {}, g.name), h('div', { class: 'small muted' },
        [g.action ? ACTION_LABELS[g.action] : 'Normal call handling', g.greeting_id ? `greeting: ${greetingName(g.greeting_id)}` : null, g.auto_reply ? 'custom auto-reply' : null].filter(Boolean).join(' · '))),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => groupDialog(g, route) }, 'Edit group'),
      h('button', { class: 'btn small danger', onclick: async () => {
        if (await confirmDialog(`Delete group "${g.name}"?`, 'Contacts in it are kept.')) { await attempt(() => api('DELETE', `/api/groups/${g.id}`), 'Group deleted'); location.hash = '#/contacts'; }
      } }, 'Delete'))));
  }
  if (!items.length) { append(main, h('div', { class: 'card empty' }, icon('users'), h('p', {}, q ? 'No matches.' : 'No contacts yet.'))); return; }
  append(main, h('div', { class: 'card flush' }, h('ul', { class: 'list' }, items.map((c) => h('li', {},
    h('div', { class: 'item', onclick: () => contactDialog(c, route) },
      avatar({ contact_name: c.name }, c.action === 'block' || c.action === 'ditch' ? 'blocked' : ''),
      h('div', { class: 'body' }, h('div', { class: 'who' }, c.name),
        h('div', { class: 'snippet' }, c.phones.map((p) => fmtPhone(p.phone)).join(', ')),
        h('div', { class: 'row wrap', style: { marginTop: '4px' } },
          c.group_id ? h('span', { class: 'tag' }, (groups.find((g) => g.id === c.group_id) || {}).name) : null,
          c.greeting_id ? h('span', { class: 'tag accent' }, 'Personal greeting') : null,
          c.action ? h('span', { class: `tag ${c.action === 'allow' ? 'ok' : 'danger'}` }, ACTION_LABELS[c.action]) : null))))))));
}

function greetingName(id) { return (state.greetings || []).find((g) => g.id === id)?.name || 'missing'; }
function greetingOptions(noneLabel = 'Use the normal greeting') { return [[null, noneLabel], ...(state.greetings || []).map((g) => [g.id, g.name])]; }

async function contactDialog(c, done) {
  if (!state.groups) await loadGroups();
  if (!state.greetings) await loadGreetings();
  const v = { name: c.name || '', first_name: c.first_name || '', email: c.email || '', group_id: c.group_id || null, greeting_id: c.greeting_id || null, action: c.action || null, auto_reply: c.auto_reply || '', notes: c.notes || '' };
  const phones = h('div', { class: 'stack' });
  const addPhone = (val = '') => phones.append(h('div', { class: 'row' }, h('input', { type: 'tel', value: fmtPhone(val) === 'Unknown caller' ? '' : val ? fmtPhone(val) : '', placeholder: '(555) 123-4567' }),
    h('button', { class: 'btn ghost small', type: 'button', onclick: (e) => e.target.closest('.row').remove(), 'aria-label': 'Remove number' }, '✕')));
  (c.phones && c.phones.length ? c.phones : [{ phone: '' }]).forEach((p) => addPhone(p.phone));
  const inp = (k, type = 'text', ph = '') => { const i = h('input', { type, value: v[k], placeholder: ph }); i.addEventListener('input', () => { v[k] = i.value; }); return i; };
  const content = h('div', { class: 'stack' },
    h('div', { class: 'grid2' }, field('Name', inp('name')), field('Name for greeting', inp('first_name', 'text', 'e.g. Sam'), 'Said in "Hi, Sam" before your greeting')),
    field('Phone numbers', h('div', {}, phones, h('button', { class: 'btn small ghost', type: 'button', onclick: () => addPhone() }, '+ Add number'))),
    field('Email', inp('email', 'email')),
    h('div', { class: 'grid2' },
      field('Group', select([[null, 'None'], ...state.groups.map((g) => [g.id, g.name])], v.group_id, (x) => { v.group_id = x || null; })),
      field('Greeting', select(greetingOptions('Group or normal greeting'), v.greeting_id, (x) => { v.greeting_id = x || null; }))),
    field('When they call', select([[null, 'Normal (use group setting)'], ...Object.entries(ACTION_LABELS)], v.action, (x) => { v.action = x || null; })),
    field('Auto-reply text', (() => { const t = h('textarea', { rows: 2, placeholder: 'Leave blank to use the group or default auto-reply' }, v.auto_reply); t.addEventListener('input', () => { v.auto_reply = t.value; }); return t; })()),
    field('Notes', (() => { const t = h('textarea', { rows: 2 }, v.notes); t.addEventListener('input', () => { v.notes = t.value; }); return t; })()),
    c.id ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => {
      if (await confirmDialog(`Delete ${c.name}?`, 'Their calls will be treated like any unknown caller.')) { await attempt(() => api('DELETE', `/api/contacts/${c.id}`), 'Deleted'); document.querySelectorAll('.overlay').forEach((o) => o.remove()); done && done(); }
    } }, 'Delete contact') : null);
  modal(c.id ? 'Edit contact' : 'New contact', content, [{
    label: 'Save', onclick: async () => {
      const body = { ...v, phones: [...phones.querySelectorAll('input')].map((i) => i.value).filter(Boolean) };
      const r = await attempt(() => (c.id ? api('PUT', `/api/contacts/${c.id}`, body) : api('POST', '/api/contacts', body)), 'Saved');
      if (!r) return false;
      done && done();
    },
  }]);
}

async function groupDialog(g, done) {
  if (!state.greetings) await loadGreetings();
  const v = { name: g.name || '', action: g.action || null, greeting_id: g.greeting_id || null, auto_reply: g.auto_reply || '' };
  const name = h('input', { type: 'text', value: v.name, placeholder: 'e.g. Family, Work, Doctors' });
  const auto = h('textarea', { rows: 2, placeholder: 'Leave blank to use your default auto-reply' }, v.auto_reply);
  modal(g.id ? 'Edit group' : 'New group', h('div', { class: 'stack' },
    field('Name', name),
    field('Greeting for this group', select(greetingOptions(), v.greeting_id, (x) => { v.greeting_id = x || null; })),
    field('When people in this group call', select([[null, 'Normal'], ...Object.entries(ACTION_LABELS).filter(([k]) => k !== 'allow')], v.action, (x) => { v.action = x || null; })),
    field('Auto-reply text', auto, 'Use {caller} for their name.')), [{
    label: 'Save', onclick: async () => {
      const body = { ...v, name: name.value, auto_reply: auto.value };
      const r = await attempt(() => (g.id ? api('PUT', `/api/groups/${g.id}`, body) : api('POST', '/api/groups', body)), 'Saved');
      if (!r) return false;
      done && done();
    },
  }]);
}

// ---------- greetings ----------
const VOICES = [
  ['Polly.Joanna-Neural', 'Joanna (US, female)'], ['Polly.Matthew-Neural', 'Matthew (US, male)'],
  ['Polly.Ruth-Neural', 'Ruth (US, female)'], ['Polly.Stephen-Neural', 'Stephen (US, male)'],
  ['Polly.Danielle-Neural', 'Danielle (US, female)'], ['Polly.Gregory-Neural', 'Gregory (US, male)'],
  ['Polly.Amy-Neural', 'Amy (UK, female)'], ['Polly.Brian-Neural', 'Brian (UK, male)'],
  ['Polly.Olivia-Neural', 'Olivia (AU, female)'], ['Polly.Lupe-Neural', 'Lupe (US Spanish, female)'],
];

async function viewGreetings() {
  const main = renderShell('greetings');
  const [greetings, s] = await Promise.all([loadGreetings(), loadSettings(true)]);
  const roles = (g) => [
    s.default_greeting_id === g.id && ['Default', 'accent'],
    s.after_hours_greeting_id === g.id && ['After hours', ''],
    s.away_greeting_id === g.id && ['Away', 'warn'],
  ].filter(Boolean);

  append(main, 
    h('div', { class: 'page-head' }, h('h1', {}, 'Greetings'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => recordDialog() }, icon('mic'), 'Record'),
      h('button', { class: 'btn', onclick: () => uploadDialog() }, 'Upload'),
      h('button', { class: 'btn primary', onclick: () => ttsDialog({}) }, 'Type a greeting')),
    h('p', { class: 'muted small', style: { marginTop: '-8px' } }, 'You can also record one by phone: call your MyMail number, press * during the greeting, enter your PIN, then press 3.'),
  );

  if (!greetings.length) {
    append(main, h('div', { class: 'card empty' }, icon('mic'), h('p', {}, 'No greetings yet. Callers hear a standard one:'),
      h('p', {}, h('i', {}, s.owner_name ? `"Hi, you've reached ${s.owner_name}. I can't take your call right now. Please leave a message after the tone."` : '"The person you are calling is not available. Please leave a message after the tone."'))));
  } else {
    append(main, h('div', { class: 'card flush' }, h('ul', { class: 'list' }, greetings.map((g) => h('li', { class: 'item', style: { cursor: 'default', flexWrap: 'wrap' } },
      h('div', { class: 'body', style: { minWidth: '220px' } },
        h('div', { class: 'row wrap' }, h('b', {}, g.name), roles(g).map(([l, k]) => h('span', { class: `tag ${k}` }, l))),
        g.type === 'tts' ? h('div', { class: 'snippet', style: { WebkitLineClamp: 'unset' } }, `"${g.text}"`) : h('audio', { controls: true, preload: 'none', src: g.audio_url, style: { width: '100%', marginTop: '8px' } })),
      h('div', { class: 'row wrap' },
        g.type === 'tts' ? h('button', { class: 'btn small', onclick: () => preview(g.text, s) }, 'Preview') : null,
        s.default_greeting_id !== g.id ? h('button', { class: 'btn small', onclick: async () => { await saveSettings({ default_greeting_id: g.id }, 'Default greeting set'); viewGreetings(); } }, 'Make default') : null,
        h('button', { class: 'btn small', onclick: () => (g.type === 'tts' ? ttsDialog(g) : renameDialog(g)) }, 'Edit'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (await confirmDialog(`Delete "${g.name}"?`, 'Anyone using it will get your default greeting.')) { await attempt(() => api('DELETE', `/api/greetings/${g.id}`), 'Deleted'); viewGreetings(); }
        } }, 'Delete')))))));
  }

  // When each greeting plays
  const bh = s.business_hours;
  const days = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
  const hoursRows = h('div', { class: 'stack' }, days.map(([d, l]) => {
    const on = h('input', { type: 'checkbox', checked: Boolean(bh[d]) });
    const start = h('input', { type: 'time', value: bh[d]?.[0] || '09:00' });
    const end = h('input', { type: 'time', value: bh[d]?.[1] || '17:00' });
    const save = () => { bh[d] = on.checked ? [start.value, end.value] : null; saveSettings({ business_hours: bh }); };
    on.addEventListener('change', save); start.addEventListener('change', save); end.addEventListener('change', save);
    return h('div', { class: 'row' }, h('label', { class: 'row', style: { width: '80px' } }, on, l), start, h('span', {}, 'to'), end);
  }));

  const awayUntil = h('input', { type: 'datetime-local', value: s.away_until ? toLocalInput(s.away_until) : '' });
  awayUntil.addEventListener('change', () => saveSettings({ away_until: awayUntil.value ? new Date(awayUntil.value).toISOString() : null }));

  append(main, 
    h('div', { class: 'card stack', style: { marginTop: '16px' } }, h('h2', {}, 'Who hears what'),
      h('p', { class: 'muted small' }, 'Order of priority: Away greeting → the contact\'s own greeting → their group\'s greeting → after-hours greeting → default.'),
      toggle('Smart greeting', s.smart_greeting, (x) => saveSettings({ smart_greeting: x }), 'Contacts hear "Hi, Sam" in a computer voice before your greeting, so they know they reached the right person.'),
      field('Default greeting', select(greetingOptions('Built-in greeting'), s.default_greeting_id, (x) => saveSettings({ default_greeting_id: x || null })))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Away / vacation'),
      toggle('Away mode', s.away_enabled, (x) => saveSettings({ away_enabled: x }), 'Everyone hears your away greeting, and ring-first mode stops ringing you.'),
      h('div', { class: 'grid2' },
        field('Away greeting', select(greetingOptions('Choose one'), s.away_greeting_id, (x) => saveSettings({ away_greeting_id: x || null }))),
        field('Turn off automatically at', awayUntil, 'Optional'))),
    h('div', { class: 'card stack' }, h('h2', {}, 'After-hours greeting'),
      toggle('Use a different greeting outside business hours', s.business_hours_enabled, (x) => saveSettings({ business_hours_enabled: x })),
      field('After-hours greeting', select(greetingOptions('Choose one'), s.after_hours_greeting_id, (x) => saveSettings({ after_hours_greeting_id: x || null }))),
      h('details', {}, h('summary', {}, `Business hours (${s.timezone})`), h('div', { style: { marginTop: '12px' } }, hoursRows))),
  );
}

function toLocalInput(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function preview(text, s) {
  if (!('speechSynthesis' in window)) return toast('Preview is not supported in this browser', 'error');
  speechSynthesis.cancel();
  const t = String(text).replace(/\{(caller|first_name)\}/gi, 'Sam').replace(/\{(owner|name|my_name)\}/gi, s.owner_name || 'me');
  speechSynthesis.speak(new SpeechSynthesisUtterance(t));
  toast('Preview uses your browser\'s voice. Callers hear the voice you picked.');
}

function ttsDialog(g) {
  const s = state.settings;
  const name = h('input', { type: 'text', value: g.name || '', placeholder: 'e.g. Main, Work, Holiday' });
  const text = h('textarea', { rows: 4, placeholder: "Hi, you've reached {owner}. Leave a message and I'll call you back." }, g.text || '');
  let voice = g.voice || s.tts_voice;
  const makeDefault = h('input', { type: 'checkbox', checked: !g.id && !s.default_greeting_id });
  modal(g.id ? 'Edit greeting' : 'Type a greeting', h('div', { class: 'stack' },
    field('Name', name), field('What callers hear', text, 'Use {caller} for the contact\'s name and {owner} for yours.'),
    field('Voice', select(VOICES, voice, (x) => { voice = x; })),
    h('button', { class: 'btn small', type: 'button', onclick: () => preview(text.value, s) }, 'Preview'),
    g.id ? null : h('label', { class: 'row' }, makeDefault, 'Make this my default greeting')), [{
    label: 'Save', onclick: async () => {
      const body = { name: name.value, text: text.value, voice, make_default: makeDefault.checked };
      const r = await attempt(() => (g.id ? api('PUT', `/api/greetings/${g.id}`, body) : api('POST', '/api/greetings', body)), 'Saved');
      if (!r) return false;
      viewGreetings();
    },
  }]);
}

function renameDialog(g) {
  const name = h('input', { type: 'text', value: g.name });
  modal('Rename greeting', field('Name', name), [{
    label: 'Save', onclick: async () => { await attempt(() => api('PUT', `/api/greetings/${g.id}`, { name: name.value }), 'Saved'); viewGreetings(); },
  }]);
}

function uploadDialog() {
  const name = h('input', { type: 'text', placeholder: 'Greeting name' });
  const file = h('input', { type: 'file', accept: '.mp3,.wav,audio/mpeg,audio/wav' });
  const makeDefault = h('input', { type: 'checkbox', checked: true });
  modal('Upload a greeting', h('div', { class: 'stack' }, field('Name', name), field('Audio file', file, 'MP3 or WAV, up to 10 MB.'),
    h('label', { class: 'row' }, makeDefault, 'Make this my default greeting')), [{
    label: 'Upload', onclick: async () => {
      if (!file.files[0]) { toast('Pick a file first', 'error'); return false; }
      const form = new FormData();
      form.append('name', name.value || file.files[0].name.replace(/\.\w+$/, ''));
      form.append('make_default', String(makeDefault.checked));
      form.append('audio', file.files[0]);
      const r = await attempt(() => api('POST', '/api/greetings/upload', form, { raw: true }), 'Uploaded');
      if (!r) return false;
      viewGreetings();
    },
  }]);
}

/** Record in the browser, then convert to an 8 kHz WAV, which phone networks can play. */
function recordDialog() {
  let recorder = null;
  let chunks = [];
  let wav = null;
  let started = 0;
  let tick = null;
  const status = h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Ready when you are.'));
  const player = h('audio', { controls: true, class: 'hidden', style: { width: '100%' } });
  const name = h('input', { type: 'text', placeholder: 'Greeting name', value: 'My greeting' });
  const makeDefault = h('input', { type: 'checkbox', checked: true });
  const btn = h('button', { class: 'btn primary', type: 'button' }, icon('mic'), 'Start recording');

  btn.addEventListener('click', async () => {
    if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        clearInterval(tick);
        stream.getTracks().forEach((t) => t.stop());
        status.replaceChildren(h('span', { class: 'muted' }, 'Processing…'));
        try {
          wav = await toWav(new Blob(chunks, { type: recorder.mimeType }));
          player.src = URL.createObjectURL(wav);
          player.classList.remove('hidden');
          status.replaceChildren(h('span', { class: 'muted' }, 'Listen back, then save or record again.'));
        } catch (e) { status.replaceChildren(h('span', { style: { color: 'var(--danger)' } }, `Could not process audio: ${e.message}`)); }
        btn.replaceChildren(icon('mic'), 'Record again');
      };
      recorder.start();
      started = Date.now();
      btn.replaceChildren('Stop');
      tick = setInterval(() => status.replaceChildren(h('span', { class: 'rec-dot' }), ` Recording ${fmtDur(Math.floor((Date.now() - started) / 1000))}`), 250);
    } catch (e) {
      toast(`Microphone unavailable: ${e.message}`, 'error');
    }
  });

  modal('Record a greeting', h('div', { class: 'stack' }, btn, status, player, field('Name', name), h('label', { class: 'row' }, makeDefault, 'Make this my default greeting')), [{
    label: 'Save', onclick: async () => {
      if (!wav) { toast('Record something first', 'error'); return false; }
      const form = new FormData();
      form.append('name', name.value || 'My greeting');
      form.append('make_default', String(makeDefault.checked));
      form.append('audio', wav, 'greeting.wav');
      const r = await attempt(() => api('POST', '/api/greetings/upload', form, { raw: true }), 'Greeting saved');
      if (!r) return false;
      viewGreetings();
    },
  }]);
}

async function toWav(blob) {
  const rate = 8000;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close();
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const data = (await offline.startRendering()).getChannelData(0);
  // normalize gently so quiet laptop mics are audible on a phone
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? Math.min(0.9 / peak, 4) : 1;
  const buf = new ArrayBuffer(44 + data.length * 2);
  const view = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i] * gain)) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------- blocking ----------
async function viewBlocking() {
  const main = renderShell('blocking');
  const [s, { items: rules }, summary] = await Promise.all([loadSettings(true), api('GET', '/api/rules'), api('GET', '/api/summary')]);
  const fileInput = h('input', { type: 'file', accept: '.txt,.csv,text/plain', class: 'hidden', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = await attempt(() => api('POST', '/api/rules/import?action=ditch', f, { raw: true }));
    if (r) { toast(`Added ${r.added} numbers${r.skipped ? `, skipped ${r.skipped}` : ''}`); viewBlocking(); }
  } });

  append(main, 
    h('div', { class: 'page-head' }, h('h1', {}, 'Blocking')),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, summary.week.blocked), h('span', { class: 'muted small' }, 'blocked this week')),
      h('div', { class: 'stat' }, h('b', {}, summary.blockedAllTime), h('span', { class: 'muted small' }, 'blocked all time')),
      h('div', { class: 'stat' }, h('b', {}, summary.week.spam), h('span', { class: 'muted small' }, 'spam calls this week'))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Spam protection'),
      field('When a call looks like spam', select(Object.entries(ACTION_LABELS).filter(([k]) => k !== 'allow'), s.spam_action, (x) => saveSettings({ spam_action: x })),
        '"Ditch" answers with the three-tone "number not in service" message. Robodialers hear that and remove your number.'),
      field('Callers who hide their number', select([['voicemail', 'Let them leave a voicemail'], ['challenge', 'Make them press a key first'], ['ditch', 'Ditch'], ['block', 'Block']], s.anonymous_action, (x) => saveSettings({ anonymous_action: x }))),
      toggle('Press-a-key check for unknown callers', s.screen_unknown, (x) => saveSettings({ screen_unknown: x }),
        'Anyone not in your contacts must press a random digit before reaching voicemail. Stops nearly all robocalls; real people barely notice.'),
      toggle('Neighbor-spoofing detection', s.neighbor_spoof_detection, (x) => saveSettings({ neighbor_spoof_detection: x }), 'Flag callers faking a number that looks like yours (same area code and prefix).'),
      toggle('Use carrier caller-ID verification (STIR/SHAKEN)', s.use_stir_shaken, (x) => saveSettings({ use_stir_shaken: x }), 'Counts against callers whose caller ID failed verification.'),
      toggle('Look up caller names', s.cnam_lookup, (x) => saveSettings({ cnam_lookup: x }), 'Uses Twilio Lookup for unknown callers (about $0.01 each). Catches carrier "Scam Likely" labels and shows names in your call log.'),
      field('Sensitivity', select([[40, 'Aggressive'], [70, 'Balanced (recommended)'], [90, 'Relaxed']], s.spam_threshold, (x) => saveSettings({ spam_threshold: Number(x) })),
        'Contacts always get through no matter what.')),
    h('div', { class: 'card stack' },
      h('div', { class: 'row wrap' }, h('h2', { style: { margin: 0 } }, 'Your block list'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: () => fileInput.click() }, 'Import list'), fileInput,
        h('a', { class: 'btn small', href: '/api/rules/export.txt' }, 'Export'),
        h('button', { class: 'btn small primary', onclick: () => ruleDialog() }, 'Add')),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Block single numbers or whole prefixes (for example every call from area code 876). Import a text file with one number per line; end a line with * to block a prefix.'),
      rules.length ? h('ul', { class: 'list' }, rules.map((r) => h('li', { class: 'item', style: { cursor: 'default', padding: '10px 0' } },
        h('div', { class: 'body' },
          h('div', { class: 'who mono' }, r.match_type === 'prefix' ? `${r.pattern}…` : fmtPhone(r.pattern)),
          h('div', { class: 'row wrap small' }, h('span', { class: `tag ${r.action === 'allow' ? 'ok' : 'danger'}` }, ACTION_LABELS[r.action]),
            r.label ? h('span', { class: 'muted' }, r.label) : null, r.hits ? h('span', { class: 'muted' }, `${r.hits} call${r.hits === 1 ? '' : 's'} stopped`) : null)),
        h('button', { class: 'btn small ghost', onclick: async () => { await attempt(() => api('DELETE', `/api/rules/${r.id}`), 'Removed'); viewBlocking(); } }, 'Remove')))) : h('p', { class: 'muted' }, 'Nothing blocked yet. Use "Block" on any call or voicemail to add it here.')),
  );
}

function ruleDialog() {
  const pattern = h('input', { type: 'text', placeholder: '(555) 123-4567 or 876' });
  const label = h('input', { type: 'text', placeholder: 'Optional, e.g. "car warranty"' });
  let type = 'exact';
  let action = 'ditch';
  modal('Add to block list', h('div', { class: 'stack' },
    field('Match', select([['exact', 'This exact number'], ['prefix', 'Any number starting with (area code or prefix)']], type, (x) => { type = x; })),
    field('Number or prefix', pattern, 'A bare 3-digit prefix is treated as a US/Canada area code.'),
    field('Action', select(Object.entries(ACTION_LABELS), action, (x) => { action = x; })),
    field('Label', label)), [{
    label: 'Add', onclick: async () => {
      const r = await attempt(() => api('POST', '/api/rules', { pattern: pattern.value, match_type: type, action, label: label.value }), 'Added');
      if (!r) return false;
      viewBlocking();
    },
  }]);
}

// ---------- settings ----------
async function viewSettings() {
  const main = renderShell('settings');
  const [s, summary] = await Promise.all([loadSettings(true), api('GET', '/api/summary')]);
  const text = (key, type = 'text', placeholder = '') => {
    const i = h('input', { type, value: s[key] ?? '', placeholder });
    i.addEventListener('change', () => saveSettings({ [key]: type === 'number' ? Number(i.value) : i.value }));
    return i;
  };
  const area = (key, placeholder = '') => {
    const t = h('textarea', { rows: 3, placeholder }, s[key] || '');
    t.addEventListener('change', () => saveSettings({ [key]: t.value }));
    return t;
  };
  const owner = h('input', { type: 'tel', value: s.owner_numbers.map(fmtPhone).join(', '), placeholder: '(555) 123-4567' });
  owner.addEventListener('change', async () => { const r = await saveSettings({ owner_numbers: owner.value.split(',').map((x) => x.trim()).filter(Boolean) }); if (r) owner.value = r.owner_numbers.map(fmtPhone).join(', '); });
  const ring = h('input', { type: 'tel', value: s.ring_number ? fmtPhone(s.ring_number) : '', placeholder: 'Your cell number' });
  ring.addEventListener('change', () => saveSettings({ ring_number: ring.value }));
  const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [s.timezone]).filter((z) => /^(America|US|Canada|Pacific|Europe|Australia|Asia|Africa|Atlantic)\//.test(z) || z === s.timezone);

  const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', placeholder: s.phone_pin_set ? '•••• (set)' : '4 to 12 digits' });
  const savePin = async () => {
    const r = await attempt(() => api('POST', '/api/settings/pin', { pin: pin.value }), pin.value ? 'PIN saved' : 'PIN removed');
    if (r) { pin.value = ''; pin.placeholder = r.phone_pin_set ? '•••• (set)' : '4 to 12 digits'; }
  };

  append(main, 
    h('div', { class: 'page-head' }, h('h1', {}, 'Settings'), h('span', { class: 'muted small' }, 'Changes save automatically')),
    forwardingCard(s, summary.setup),
    h('div', { class: 'card stack' }, h('h2', {}, 'You'),
      h('div', { class: 'grid2' },
        field('Your name', text('owner_name', 'text', 'e.g. Ell'), 'Used in the built-in greeting and {owner}.'),
        field('Your cell number(s)', owner, 'Separate with commas. Used for phone access and text alerts.')),
      field('Time zone', select(zones.map((z) => [z, z.replace(/_/g, ' ')]), s.timezone, (x) => saveSettings({ timezone: x })))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Call handling'),
      field('How calls reach MyMail', select([
        ['voicemail', 'Carrier forwarding: my phone rings first, unanswered calls forward here'],
        ['ring_first', 'MyMail number is my public number: ring my cell, then voicemail'],
      ], s.mode, async (x) => { await saveSettings({ mode: x }); viewSettings(); })),
      s.mode === 'ring_first' ? h('div', { class: 'stack' },
        h('div', { class: 'grid2' }, field('Ring this number', ring), field('Ring for (seconds)', text('ring_timeout', 'number'))),
        toggle('Announce calls ("press 1 to answer")', s.ring_screen, (x) => saveSettings({ ring_screen: x }), 'Keeps your cell\'s own voicemail from grabbing the call. Recommended.'),
        toggle('Do not disturb', s.dnd, (x) => saveSettings({ dnd: x }), 'Send every call straight to voicemail.')) : null,
      field('Longest message (seconds)', text('max_message_seconds', 'number'))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Check messages by phone'),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Call your MyMail number from your cell, or press * during your greeting from any phone, then enter your PIN. You can listen, save, delete, call back, and record a new greeting.'),
      h('div', { class: 'row' }, pin, h('button', { class: 'btn', onclick: savePin }, 'Save PIN')),
      toggle('Skip the PIN when calling from my cell', s.pin_skip_own_phone, (x) => saveSettings({ pin_skip_own_phone: x }), 'Convenient, but caller ID can be faked. Leave off unless you accept that risk.')),
    h('div', { class: 'card stack' }, h('h2', {}, 'Notifications'),
      field('Email me new voicemail at', text('notify_email', 'email', 'you@example.com'), summary.setup.email ? 'Includes the transcript.' : 'Email needs SMTP settings in the server .env file first.'),
      toggle('Attach the audio file', s.notify_email_attach_audio, (x) => saveSettings({ notify_email_attach_audio: x })),
      field('Push notifications (ntfy)', text('notify_ntfy_url', 'url', 'https://ntfy.sh/your-secret-topic'),
        h('span', {}, 'Free phone push alerts: install the ntfy app, subscribe to a hard-to-guess topic, paste its URL here. ', h('a', { href: 'https://ntfy.sh', target: '_blank', rel: 'noopener' }, 'ntfy.sh'))),
      toggle('Text my cell', s.notify_sms, (x) => saveSettings({ notify_sms: x }), 'Sent from your MyMail number via Twilio. Requires US carrier (A2P) registration; see README.'),
      field('Webhook URL', text('notify_webhook_url', 'url', 'https://…'), 'Receives a JSON POST for each event. For Home Assistant, Zapier, etc.'),
      toggle('Also notify about missed calls with no message', s.notify_missed_calls, (x) => saveSettings({ notify_missed_calls: x })),
      toggle('Also notify about blocked calls', s.notify_blocked_calls, (x) => saveSettings({ notify_blocked_calls: x })),
      toggle('Forward texts sent to my MyMail number', s.forward_sms, (x) => saveSettings({ forward_sms: x })),
      h('div', {}, h('button', { class: 'btn', onclick: async () => {
        const r = await attempt(() => api('POST', '/api/notify/test'));
        if (r) toast(r.errors.length ? `Sent via ${r.sent.join(', ') || 'nothing'}. Errors: ${r.errors.join('; ')}` : `Sent via ${r.sent.join(', ')}`, r.errors.length ? 'error' : '');
      } }, 'Send a test notification'))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Auto-reply texts'),
      toggle('Text people back automatically', s.auto_reply_enabled, (x) => saveSettings({ auto_reply_enabled: x }), 'Uses your MyMail number. Requires US carrier (A2P) registration; see README.'),
      field('Message', area('auto_reply_text'), 'Use {caller} and {owner}. Groups and contacts can have their own message.'),
      h('div', { class: 'grid2' },
        field('Who gets it', select([['voicemail', 'Callers who leave a message'], ['missed', 'Every missed call']], s.auto_reply_scope, (x) => saveSettings({ auto_reply_scope: x }))),
        field('At most once every (hours)', text('auto_reply_cooldown_hours', 'number'))),
      toggle('Only text people in my contacts', s.auto_reply_contacts_only, (x) => saveSettings({ auto_reply_contacts_only: x }), 'Recommended: avoids texting robocallers and strangers.')),
    h('div', { class: 'card stack' }, h('h2', {}, 'Transcription'),
      field('Transcribe messages with', select([
        ['twilio', 'Twilio (built in, $0.05/min, English, messages under 2 min)'],
        ['whisper', `OpenAI Whisper ($0.006/min, any language, better accuracy)${summary.setup.whisper ? '' : ' — needs OPENAI_API_KEY'}`],
        ['none', 'Don\'t transcribe'],
      ], s.transcription, (x) => saveSettings({ transcription: x })))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Storage'),
      toggle('Delete recordings from Twilio after saving them here', s.delete_from_twilio, (x) => saveSettings({ delete_from_twilio: x }), 'Your copy lives on your server. Saves Twilio storage fees and keeps things private.'),
      field('Empty trash after (days)', text('trash_retention_days', 'number'), '0 keeps trash forever.')),
  );
}

function forwardingCard(s, setup) {
  const num = setup.twilioNumber;
  if (!num) {
    return h('div', { class: 'card setup stack' }, h('h2', {}, 'Connect your phone'),
      h('p', {}, 'Set TWILIO_NUMBER in the server .env file, then come back here for your carrier\'s call forwarding codes.'));
  }
  const d10 = num.replace(/^\+1/, '');
  const dial = (code) => h('a', { href: `tel:${code.replace(/#/g, '%23')}`, class: 'mono' }, code);
  const rows = [
    ['AT&T, Cricket', [`**61*1${d10}#`, 'unanswered'], [`**67*1${d10}#`, 'busy / declined'], [`**62*1${d10}#`, 'phone off'], ['##004#', 'turn off']],
    ['T-Mobile, Mint, Metro', [`**004*1${d10}#`, 'unanswered, busy and off (one code)'], ['##004#', 'turn off']],
    ['Verizon, Visible', [`*71${d10}`, 'unanswered and busy'], ['*73', 'turn off']],
    ['Google Fi', ['Fi app → Phone settings → Call forwarding', '']],
    ['Other GSM carriers', [`**004*${num}#`, 'all conditional'], ['##004#', 'turn off']],
  ];
  return h('div', { class: 'card stack' }, h('h2', {}, 'Connect your phone'),
    h('p', { style: { margin: 0 } }, 'Your MyMail number is ', h('b', {}, fmtPhone(num)), '. Dial your carrier\'s code below from your cell (tap it on your phone) so missed calls forward here instead of to the carrier\'s voicemail. If you were using YouMail, this replaces its forwarding.'),
    h('table', { class: 'codes' }, h('tbody', {}, rows.map(([carrier, ...codes]) => h('tr', {}, h('td', {}, h('b', {}, carrier)),
      h('td', {}, codes.map(([c, what]) => h('div', {}, /^[*#]/.test(c) ? dial(c) : c, what ? h('span', { class: 'muted small' }, ` ${what}`) : null))))))),
    h('p', { class: 'help', style: { margin: 0 } }, 'Codes vary by plan; if one fails, search "conditional call forwarding" plus your carrier. To check messages by phone, call ', h('a', { href: `tel:${num}` }, fmtPhone(num)), ' from your cell.'));
}

// ---------- router ----------
async function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  const [view, id] = path.split('/');
  try {
    const me = await api('GET', '/api/me');
    if (!me.authed) return renderLogin();
    if (view === 'voicemail' && id) return await viewVoicemail(Number(id));
    if (view === 'calls') return await viewCalls(params);
    if (view === 'contacts') return await viewContacts(params);
    if (view === 'greetings') return await viewGreetings();
    if (view === 'blocking') return await viewBlocking();
    if (view === 'settings') return await viewSettings();
    return await viewInbox(params);
  } catch (e) {
    if (e.message !== 'Please log in') toast(e.message, 'error');
  }
}

// Poll for new voicemail: update the badge, and refresh the inbox if it's on screen.
async function poll() {
  if (document.hidden || !document.querySelector('.shell')) return;
  try {
    const r = await api('GET', '/api/voicemails?folder=inbox&limit=20');
    const prev = state.counts.unread;
    setUnread(r.counts.unread);
    const known = state.lastVoicemailIds;
    const fresh = known ? r.items.filter((v) => !known.has(v.id)) : [];
    if (fresh.length) {
      if ('Notification' in window && Notification.permission === 'granted') {
        for (const v of fresh) new Notification(`Voicemail from ${whoOf(v)}`, { body: v.transcript || '', icon: '/icon.svg' });
      }
      const current = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
      const onInbox = current === '' || current === 'inbox';
      if (onInbox) route();
      else state.lastVoicemailIds = new Set(r.items.map((v) => v.id));
    }
    void prev;
  } catch { /* offline */ }
}

window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', poll);
setInterval(poll, 30_000);
document.addEventListener('click', () => {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}, { once: true });
route();
