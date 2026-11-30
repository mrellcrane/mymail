'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { formatPhone } = require('./phone');

function fmtDuration(sec) {
  sec = Number(sec) || 0;
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function callerLabel(x) {
  const name = x.contact_name || x.caller_name;
  const num = formatPhone(x.from_number);
  return name && name !== x.from_number ? `${name} ${num}` : num;
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Sends alerts over whatever channels are configured: email (with the audio attached),
 * SMS to your cell, ntfy push notifications, and a generic JSON webhook.
 */
function createNotifier({ config, store, twilio, links, sendMail = null, fetchImpl = globalThis.fetch, log = console }) {
  let transport = null;

  function mailConfigured() {
    return Boolean(sendMail || config.smtp.url || config.smtp.host);
  }

  async function email(msg) {
    if (sendMail) return sendMail(msg);
    if (!transport) {
      const nodemailer = require('nodemailer');
      transport = config.smtp.url
        ? nodemailer.createTransport(config.smtp.url)
        : nodemailer.createTransport({
          host: config.smtp.host, port: config.smtp.port, secure: config.smtp.secure,
          auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
        });
    }
    return transport.sendMail({ from: config.smtp.from || config.smtp.user, ...msg });
  }

  async function ntfy(url, { title, body, click, priority = 3, tags = [] }) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Title: title.replace(/[^\x20-\x7E]/g, ''),
        Priority: String(priority),
        ...(tags.length ? { Tags: tags.join(',') } : {}),
        ...(click ? { Click: click } : {}),
      },
      body,
    });
    if (!res.ok) throw new Error(`ntfy returned ${res.status}`);
  }

  async function webhook(url, payload) {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!res.ok) throw new Error(`webhook returned ${res.status}`);
  }

  async function smsOwner(settings, body) {
    const to = settings.owner_numbers?.[0];
    if (!to || !twilio.configured) return;
    await twilio.sendSms(to, body);
    store.logSms('out', 'notify', to, body, 'sent');
  }

  /** Run every channel; one failing channel never blocks the others. */
  async function fanOut(jobs) {
    const results = await Promise.allSettled(jobs.filter(Boolean).map(([name, fn]) => fn().then(() => name)));
    const errors = [];
    results.forEach((r) => { if (r.status === 'rejected') { errors.push(String(r.reason?.message || r.reason)); log.error('[notify]', r.reason?.message || r.reason); } });
    return { sent: results.filter((r) => r.status === 'fulfilled').map((r) => r.value), errors };
  }

  function audioAttachment(vm) {
    if (!vm.audio_file) return [];
    const file = path.join(config.dataDir, 'voicemails', vm.audio_file);
    if (!fs.existsSync(file)) return [];
    const who = (vm.contact_name || vm.caller_name || vm.from_number || 'unknown').replace(/[^\w+ -]/g, '');
    return [{ filename: `voicemail-${who}-${vm.created_at.slice(0, 10)}${path.extname(file)}`, path: file }];
  }

  function voicemailEmail(vm, { to, attach }) {
    const who = callerLabel(vm);
    const url = links.app(`#/voicemail/${vm.id}`);
    const transcript = vm.transcript || (vm.transcript_status === 'pending' ? '(transcription still in progress)' : '(no transcription)');
    return {
      to,
      subject: `${vm.is_spam ? '[Likely spam] ' : ''}Voicemail from ${who} (${fmtDuration(vm.duration)})`,
      text: `New voicemail from ${who}\nLength: ${fmtDuration(vm.duration)}\n\n${transcript}\n\nListen: ${url}\n`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:560px">
        <p style="color:#666;margin:0 0 4px">New voicemail ${vm.is_spam ? '<b style="color:#b45309">(likely spam)</b>' : ''}</p>
        <h2 style="margin:0 0 8px">${escHtml(who)}</h2>
        <p style="color:#666;margin:0 0 16px">${fmtDuration(vm.duration)} &middot; ${escHtml(new Date(vm.created_at).toLocaleString())}</p>
        <blockquote style="margin:0 0 16px;padding:12px 16px;background:#f4f4f5;border-radius:8px">${escHtml(transcript)}</blockquote>
        <p><a href="${escHtml(url)}">Open in MyMail</a></p></div>`,
      attachments: attach ? audioAttachment(vm) : [],
    };
  }

  return {
    mailConfigured,

    async voicemail(vm) {
      const s = store.getSettings();
      const who = callerLabel(vm);
      const snippet = vm.transcript ? vm.transcript.slice(0, 280) : '';
      const url = links.app(`#/voicemail/${vm.id}`);
      return fanOut([
        s.notify_email && mailConfigured() && ['email', () => email(voicemailEmail(vm, { to: s.notify_email, attach: s.notify_email_attach_audio }))],
        s.notify_sms && !vm.is_spam && ['sms', () => smsOwner(s, `Voicemail from ${who} (${fmtDuration(vm.duration)})${snippet ? `: "${snippet}"` : ''} ${url}`)],
        s.notify_ntfy_url && ['ntfy', () => ntfy(s.notify_ntfy_url, {
          title: `Voicemail from ${who}`, body: snippet || `${fmtDuration(vm.duration)} message`, click: url,
          priority: vm.is_spam ? 2 : 4, tags: vm.is_spam ? ['warning'] : ['telephone_receiver'],
        })],
        s.notify_webhook_url && ['webhook', () => webhook(s.notify_webhook_url, { event: 'voicemail', voicemail: { ...vm, url } })],
      ]);
    },

    async call(call, kind) {
      const s = store.getSettings();
      if (kind === 'missed' && !s.notify_missed_calls) return { sent: [], errors: [] };
      if (kind === 'blocked' && !s.notify_blocked_calls) return { sent: [], errors: [] };
      const who = callerLabel(call);
      const title = kind === 'blocked' ? `Blocked call from ${who}` : `Missed call from ${who}`;
      const body = kind === 'blocked' ? (call.reason || 'Blocked') : 'No message left';
      return fanOut([
        s.notify_ntfy_url && ['ntfy', () => ntfy(s.notify_ntfy_url, { title, body, click: links.app('#/calls'), priority: kind === 'blocked' ? 1 : 3, tags: [kind === 'blocked' ? 'no_entry' : 'telephone'] })],
        s.notify_email && mailConfigured() && ['email', () => email({ to: s.notify_email, subject: title, text: `${title}\n${body}\n${links.app('#/calls')}` })],
        s.notify_webhook_url && ['webhook', () => webhook(s.notify_webhook_url, { event: `${kind}_call`, call })],
      ]);
    },

    async inboundSms({ from, body }) {
      const s = store.getSettings();
      if (!s.forward_sms) return { sent: [], errors: [] };
      const contact = store.findContactByPhone(from);
      const who = contact ? `${contact.name} ${formatPhone(from)}` : formatPhone(from);
      return fanOut([
        s.owner_numbers?.[0] && twilio.configured && ['sms', () => smsOwner(s, `Text to your MyMail number from ${who}: ${body}`)],
        s.notify_ntfy_url && ['ntfy', () => ntfy(s.notify_ntfy_url, { title: `Text from ${who}`, body, tags: ['speech_balloon'] })],
        s.notify_email && mailConfigured() && ['email', () => email({ to: s.notify_email, subject: `Text from ${who}`, text: body })],
        s.notify_webhook_url && ['webhook', () => webhook(s.notify_webhook_url, { event: 'sms', from, body })],
      ]);
    },

    /** Email a voicemail to someone else (YouMail's "forward" button). */
    async forwardVoicemail(vm, to, note = '') {
      if (!mailConfigured()) throw new Error('Email is not set up (SMTP settings missing)');
      const msg = voicemailEmail(vm, { to, attach: true });
      msg.subject = `Fwd: ${msg.subject}`;
      if (note) {
        msg.text = `${note}\n\n---\n${msg.text}`;
        msg.html = `<p>${escHtml(note)}</p><hr>${msg.html}`;
      }
      msg.text = msg.text.replace(/Listen: .*\n/, '');
      msg.html = msg.html.replace(/<p><a href=.*?Open in MyMail<\/a><\/p>/, '');
      await email(msg);
    },

    async test() {
      const s = store.getSettings();
      return fanOut([
        s.notify_email && mailConfigured() && ['email', () => email({ to: s.notify_email, subject: 'MyMail test notification', text: 'Email notifications are working.' })],
        s.notify_sms && ['sms', () => smsOwner(s, 'MyMail test: SMS notifications are working.')],
        s.notify_ntfy_url && ['ntfy', () => ntfy(s.notify_ntfy_url, { title: 'MyMail test', body: 'Push notifications are working.', click: links.app('') })],
        s.notify_webhook_url && ['webhook', () => webhook(s.notify_webhook_url, { event: 'test' })],
      ]);
    },
  };
}

module.exports = { createNotifier, fmtDuration, callerLabel };
