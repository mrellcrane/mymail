'use strict';
// Points your Twilio number's voice + SMS webhooks at this MyMail server.
// Usage: npm run configure-twilio [-- --cnam]
try { process.loadEnvFile(); } catch { /* ignore */ }
const { loadConfig } = require('../src/config');
const { createTwilioClient } = require('../src/twilio');
const { normalizePhone } = require('../src/phone');

(async () => {
  const config = loadConfig();
  const twilio = createTwilioClient(config.twilio);
  if (!twilio.configured) throw new Error('Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in .env first.');
  if (/localhost|127\.0\.0\.1/.test(config.publicBaseUrl)) {
    throw new Error(`PUBLIC_BASE_URL is ${config.publicBaseUrl}. Twilio needs a public https URL (see README: Deploying).`);
  }
  const numbers = await twilio.listIncomingNumbers();
  if (!numbers.length) throw new Error('No phone numbers on this Twilio account. Buy one in the Twilio console first.');
  const wanted = normalizePhone(config.twilio.number);
  const target = wanted ? numbers.find((n) => n.phone_number === wanted) : numbers.length === 1 ? numbers[0] : null;
  if (!target) {
    console.log('Numbers on this account:', numbers.map((n) => n.phone_number).join(', '));
    throw new Error('Set TWILIO_NUMBER in .env to the one MyMail should use.');
  }
  const cnam = process.argv.includes('--cnam');
  const base = config.publicBaseUrl;
  await twilio.updateIncomingNumber(target.sid, {
    VoiceUrl: `${base}/twilio/voice`,
    VoiceMethod: 'POST',
    StatusCallback: `${base}/twilio/status`,
    StatusCallbackMethod: 'POST',
    SmsUrl: `${base}/twilio/sms`,
    SmsMethod: 'POST',
    VoiceCallerIdLookup: cnam ? 'true' : 'false',
  });
  console.log(`Configured ${target.phone_number}:`);
  console.log(`  Voice  -> ${base}/twilio/voice`);
  console.log(`  Status -> ${base}/twilio/status`);
  console.log(`  SMS    -> ${base}/twilio/sms`);
  console.log(`  Caller name lookup (CNAM): ${cnam ? 'on (~$0.01 per call)' : 'off (pass --cnam to enable)'}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
