'use strict';
try { process.loadEnvFile(); } catch { /* no .env file, that's fine */ }

const path = require('node:path');
const { loadConfig } = require('./src/config');
const { Store } = require('./src/db');
const { createApp } = require('./src/app');

const config = loadConfig();

if (!config.password) {
  console.error('MYMAIL_PASSWORD is not set. Add it to your .env file (see .env.example) so nobody else can read your voicemail.');
  process.exit(1);
}

const store = new Store(path.join(config.dataDir, 'mymail.db'));
const { app, service, twilio } = createApp({ config, store });

const server = app.listen(config.port, () => {
  console.log(`MyMail listening on port ${config.port}`);
  console.log(`Web app:        ${config.publicBaseUrl}/`);
  console.log(`Voice webhook:  ${config.publicBaseUrl}/twilio/voice`);
  if (!twilio.configured) console.warn('Twilio credentials missing: calls will work but audio download, SMS and lookups will not.');
});

let sweeping = false;
const timer = setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  try { await service.sweep(); } catch (e) { console.error('[sweep]', e); } finally { sweeping = false; }
}, 15_000);

function shutdown() {
  clearInterval(timer);
  server.close(() => { store.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
