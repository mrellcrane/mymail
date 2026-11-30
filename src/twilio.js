'use strict';
const crypto = require('node:crypto');

/**
 * Twilio request signature check: HMAC-SHA1 over the full URL plus sorted POST params.
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, k) => {
    const v = params[k];
    return acc + (Array.isArray(v) ? v.map((x) => k + x).join('') : k + (v ?? ''));
  }, url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

function validSignature(authToken, signature, url, params) {
  if (!authToken || !signature) return false;
  const expected = Buffer.from(computeSignature(authToken, url, params));
  const got = Buffer.from(String(signature));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

/** Thin REST client. Everything here is replaceable in tests. */
function createTwilioClient(cfg, { fetchImpl = globalThis.fetch } = {}) {
  const configured = Boolean(cfg.accountSid && cfg.authToken);
  const auth = 'Basic ' + Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64');
  const base = `${cfg.apiBase}/2010-04-01/Accounts/${cfg.accountSid}`;

  async function call(method, url, form) {
    if (!configured) throw new Error('Twilio credentials are not configured');
    const res = await fetchImpl(url, {
      method,
      headers: { Authorization: auth, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    if (!res.ok && res.status !== 204) {
      const text = await res.text().catch(() => '');
      throw new Error(`Twilio ${method} ${url.replace(cfg.apiBase, '')} failed: ${res.status} ${text.slice(0, 300)}`);
    }
    return res;
  }

  return {
    configured,
    number: cfg.number,

    async sendSms(to, body) {
      const res = await call('POST', `${base}/Messages.json`, { To: to, From: cfg.number, Body: body });
      return res.json();
    },

    /** Download a recording as MP3. Accepts the RecordingUrl Twilio gave us, or a RecordingSid. */
    async downloadRecording(urlOrSid) {
      const url = /^RE[0-9a-f]{32}$/i.test(urlOrSid) ? `${base}/Recordings/${urlOrSid}` : urlOrSid;
      // Recordings can take a moment to become fetchable; retry briefly.
      let lastErr;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await call('GET', `${url.replace(/\.(mp3|wav|json)$/, '')}.mp3`);
          return Buffer.from(await res.arrayBuffer());
        } catch (e) {
          lastErr = e;
          await new Promise((r) => setTimeout(r, 750 * (attempt + 1)));
        }
      }
      throw lastErr;
    },

    async deleteRecording(sid) {
      await call('DELETE', `${base}/Recordings/${sid}.json`);
    },

    /** CNAM lookup. Returns caller name string or ''. */
    async lookupCallerName(phone) {
      const res = await call('GET', `${cfg.lookupBase}/v2/PhoneNumbers/${encodeURIComponent(phone)}?Fields=caller_name`);
      const data = await res.json();
      return data?.caller_name?.caller_name || '';
    },

    async listIncomingNumbers() {
      const res = await call('GET', `${base}/IncomingPhoneNumbers.json?PageSize=100`);
      return (await res.json()).incoming_phone_numbers || [];
    },

    async updateIncomingNumber(sid, params) {
      const res = await call('POST', `${base}/IncomingPhoneNumbers/${sid}.json`, params);
      return res.json();
    },
  };
}

module.exports = { computeSignature, validSignature, createTwilioClient };
