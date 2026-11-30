'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { Store } = require('../src/db');
const { createApp } = require('../src/app');
const { computeSignature } = require('../src/twilio');

/** Spin up a full MyMail server against a fake Twilio. */
async function startTestServer({ env = {}, settings = {}, transcriber } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mymail-test-'));
  const config = loadConfig({
    DATA_DIR: dataDir,
    MYMAIL_PASSWORD: 'hunter22',
    TWILIO_ACCOUNT_SID: 'ACtest',
    TWILIO_AUTH_TOKEN: 'secrettoken',
    TWILIO_NUMBER: '+15550001111',
    FINALIZE_DELAY_MS: '0',
    ...env,
  });
  const store = new Store(path.join(dataDir, 'test.db'));
  if (Object.keys(settings).length) store.updateSettings(settings);

  const fake = {
    configured: true,
    number: '+15550001111',
    sms: [],
    deleted: [],
    lookups: [],
    async sendSms(to, body) { this.sms.push({ to, body }); return { sid: 'SMfake' }; },
    async downloadRecording() { return Buffer.from('ID3fake-mp3-bytes'); },
    async deleteRecording(sid) { this.deleted.push(sid); },
    async lookupCallerName(p) { this.lookups.push(p); return 'SCAM LIKELY'; },
  };
  const mail = [];
  const log = { error() {}, warn() {}, log() {} };
  const { app, service, auth } = createApp({ config, store, twilio: fake, transcriber, sendMail: async (m) => mail.push(m), log });

  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  config.publicBaseUrl = base; // so signatures match what we post to

  let cookie = '';
  const h = {
    base, store, service, auth, fake, mail, config,
    async close() { await new Promise((r) => server.close(r)); store.close(); fs.rmSync(dataDir, { recursive: true, force: true }); },

    /** POST like Twilio does, with a valid signature. Returns response text. */
    async twilio(pathname, params = {}) {
      const url = base + pathname;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': computeSignature('secrettoken', url, params) },
        body: new URLSearchParams(params).toString(),
      });
      return { status: res.status, text: await res.text() };
    },

    async login() {
      const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'hunter22' }) });
      cookie = res.headers.get('set-cookie').split(';')[0];
      return res.status;
    },

    async api(method, pathname, body, { raw = false, headers = {} } = {}) {
      const res = await fetch(base + pathname, {
        method,
        headers: {
          Cookie: cookie,
          'X-Requested-With': 'mymail',
          ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      });
      const type = res.headers.get('content-type') || '';
      return { status: res.status, body: type.includes('json') ? await res.json() : await res.text(), headers: res.headers };
    },
  };
  return h;
}

/** Extract action URL path (without base) for a verb from TwiML. */
function actionOf(xml, verb) {
  const m = new RegExp(`<${verb}[^>]*action="([^"]+)"`).exec(xml);
  return m ? new URL(m[1].replace(/&amp;/g, '&')).pathname + new URL(m[1].replace(/&amp;/g, '&')).search : null;
}

function redirectOf(xml) {
  const m = /<Redirect>([^<]+)<\/Redirect>/.exec(xml);
  if (!m) return null;
  const u = new URL(m[1].replace(/&amp;/g, '&'));
  return u.pathname + u.search;
}

module.exports = { startTestServer, actionOf, redirectOf };
