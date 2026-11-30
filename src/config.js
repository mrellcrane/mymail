'use strict';
const path = require('node:path');

/** Secrets and deployment settings come from the environment. Preferences live in the database. */
function loadConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  return {
    port,
    publicBaseUrl: (env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
    dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data')),
    password: env.MYMAIL_PASSWORD || '',
    sessionSecret: env.SESSION_SECRET || '',
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID || '',
      authToken: env.TWILIO_AUTH_TOKEN || '',
      number: env.TWILIO_NUMBER || '',
      apiBase: (env.TWILIO_API_BASE || 'https://api.twilio.com').replace(/\/+$/, ''),
      lookupBase: (env.TWILIO_LOOKUP_BASE || 'https://lookups.twilio.com').replace(/\/+$/, ''),
      validateSignatures: env.TWILIO_VALIDATE_SIGNATURES !== 'false',
    },
    smtp: {
      url: env.SMTP_URL || '',
      host: env.SMTP_HOST || '',
      port: Number(env.SMTP_PORT || 587),
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.SMTP_FROM || env.SMTP_USER || '',
    },
    transcription: {
      apiKey: env.OPENAI_API_KEY || env.TRANSCRIBE_API_KEY || '',
      baseUrl: (env.TRANSCRIBE_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      model: env.TRANSCRIBE_MODEL || 'whisper-1',
    },
    // How long after a call ends before we decide it was a missed call with no message.
    finalizeDelayMs: Number(env.FINALIZE_DELAY_MS || 60_000),
    // How long to wait for a Twilio transcription before notifying without one.
    transcriptWaitMs: Number(env.TRANSCRIPT_WAIT_MS || 120_000),
  };
}

module.exports = { loadConfig };
