'use strict';
const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');
const { createAuth } = require('./auth');
const { createTwilioClient } = require('./twilio');
const { createNotifier, fmtDuration, callerLabel } = require('./notify');
const { createTranscriber } = require('./transcribe');
const { createService } = require('./service');
const { createVoiceRouter, createMediaRouter } = require('./routes/voice');
const { createApiRouter } = require('./routes/api');

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function createApp({ config, store, twilio, transcriber, sendMail, fetchImpl = globalThis.fetch, log = console }) {
  let secret = config.sessionSecret || store.getInternal('session_secret');
  if (!secret) {
    secret = crypto.randomBytes(32).toString('base64url');
    store.setInternal('session_secret', secret);
  }
  const auth = createAuth({ secret, password: config.password, secureCookies: config.publicBaseUrl.startsWith('https://') });
  twilio = twilio || createTwilioClient(config.twilio, { fetchImpl });
  transcriber = transcriber || createTranscriber(config.transcription, { fetchImpl });

  const links = {
    app: (hash = '') => `${config.publicBaseUrl}/${hash}`,
    share: (id, exp) => `${config.publicBaseUrl}/share/${id}?e=${exp}&s=${auth.mediaSig('share', id, String(exp))}`,
  };
  const notifier = createNotifier({ config, store, twilio, links, sendMail, fetchImpl, log });
  const service = createService({ config, store, twilio, notifier, transcriber, log });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    });
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.use('/twilio', createVoiceRouter({ config, store, twilio, auth, service, log }));
  app.use('/media', createMediaRouter({ config, store, auth }));
  app.use('/api', createApiRouter({ config, store, twilio, auth, service, notifier, transcriber, links }));

  // Public page for a shared voicemail link.
  app.get('/share/:id', (req, res) => {
    const id = Number(req.params.id);
    const { e, s } = req.query;
    const vm = auth.verifyMedia('share', id, s, String(e || '')) && Number(e) > Date.now() ? store.getVoicemail(id) : null;
    res.set('X-Robots-Tag', 'noindex');
    if (!vm || vm.folder === 'trash' || !vm.audio_file) {
      return res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><title>Link expired</title><body style="font-family:system-ui;padding:2rem">This voicemail link has expired or been removed.</body>');
    }
    const audio = `/media/vm/${id}?e=${encodeURIComponent(e)}&s=${encodeURIComponent(s)}`;
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Shared voicemail</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f7f9;color:#18181b;margin:0;padding:24px}
.card{max-width:520px;margin:0 auto;background:#fff;border-radius:14px;padding:24px;box-shadow:0 1px 3px #0001}
h1{font-size:20px;margin:0 0 4px}.meta{color:#71717a;margin:0 0 16px}audio{width:100%}
blockquote{margin:16px 0 0;padding:12px 16px;background:#f4f4f5;border-radius:8px;line-height:1.5}
@media(prefers-color-scheme:dark){body{background:#0b0b0d;color:#e4e4e7}.card{background:#18181b}blockquote{background:#27272a}}</style></head>
<body><div class="card"><h1>Voicemail from ${escHtml(callerLabel(vm))}</h1>
<p class="meta">${escHtml(new Date(vm.created_at).toUTCString())} &middot; ${fmtDuration(vm.duration)}</p>
<audio controls preload="metadata" src="${escHtml(audio)}"></audio>
${vm.transcript ? `<blockquote>${escHtml(vm.transcript)}</blockquote>` : ''}
<p class="meta" style="margin-top:16px"><a href="${escHtml(audio)}" download>Download</a></p></div></body></html>`);
  });

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: '1h' }));

  return { app, auth, service, notifier, twilio, links };
}

module.exports = { createApp };
