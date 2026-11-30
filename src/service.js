'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isAnonymous, normalizePhone } = require('./phone');
const { renderTemplate } = require('./greetings');

const MIN_MESSAGE_SECONDS = 2;
const IN_PROGRESS = new Set(['incoming', 'challenged']);

/**
 * Everything that happens after Twilio hands us a recording or a finished call:
 * saving audio, transcription, notifications, auto-reply texts, cleanup.
 */
function createService({ config, store, twilio, notifier, transcriber, log = console }) {
  const pending = new Set();
  const vmDir = path.join(config.dataDir, 'voicemails');
  const greetingDir = path.join(config.dataDir, 'greetings');
  fs.mkdirSync(vmDir, { recursive: true });
  fs.mkdirSync(greetingDir, { recursive: true });

  /** Run work after responding to Twilio, without losing errors. Tests can await `idle()`. */
  function background(fn) {
    const p = Promise.resolve().then(fn).catch((e) => log.error('[background]', e)).finally(() => pending.delete(p));
    pending.add(p);
    return p;
  }

  async function idle() {
    while (pending.size) await Promise.all([...pending]);
  }

  function transcriptionMode() {
    const mode = store.getSettings().transcription;
    if (mode === 'whisper' && !transcriber.configured) return 'none';
    return mode;
  }

  async function bestEffortDeleteRecording(sid) {
    if (!sid || !twilio.configured) return;
    try { await twilio.deleteRecording(sid); } catch (e) { log.warn('[twilio] could not delete recording', sid, e.message); }
  }

  async function downloadAudio(vm, urlOrSid) {
    const buf = await twilio.downloadRecording(urlOrSid || vm.recording_sid);
    const file = `${vm.id}-${vm.recording_sid}.mp3`;
    fs.writeFileSync(path.join(vmDir, file), buf);
    return store.updateVoicemail(vm.id, { audio_file: file, ready: 1 });
  }

  async function whisper(vm) {
    try {
      const text = await transcriber.transcribe(path.join(vmDir, vm.audio_file));
      return store.updateVoicemail(vm.id, { transcript: text, transcript_status: 'completed' });
    } catch (e) {
      log.error('[transcribe]', e.message);
      return store.updateVoicemail(vm.id, { transcript_status: 'failed' });
    }
  }

  /** Twilio finished a voicemail recording. */
  async function handleRecording({ RecordingSid, RecordingUrl, RecordingDuration, CallSid }) {
    const duration = Number(RecordingDuration) || 0;
    if (duration < MIN_MESSAGE_SECONDS) {
      await bestEffortDeleteRecording(RecordingSid);
      return null;
    }
    const existing = store.get('SELECT * FROM voicemails WHERE recording_sid = ?', RecordingSid);
    if (existing?.ready) return existing; // duplicate callback

    const call = store.getCallBySid(CallSid);
    const mode = transcriptionMode();
    let vm = store.upsertVoicemailFromRecording({
      recording_sid: RecordingSid,
      call_sid: CallSid,
      from_number: call?.from_number || '',
      caller_name: call?.caller_name || null,
      contact_id: call?.contact_id || null,
      duration,
      is_spam: call?.is_spam,
      transcript_status: mode === 'none' ? 'none' : 'pending',
    });
    if (call) store.updateCall(CallSid, { disposition: 'voicemail' });

    vm = await downloadAudio(vm, RecordingUrl);
    if (mode === 'whisper') vm = await whisper(vm);
    if (vm.transcript_status !== 'pending') await notifyVoicemail(vm.id);
    return vm;
  }

  /** Twilio's built-in transcription arrived. */
  async function handleTwilioTranscript({ RecordingSid, TranscriptionText, TranscriptionStatus }) {
    if (!RecordingSid) return null;
    const ok = TranscriptionStatus === 'completed';
    const vm = store.setTranscript(RecordingSid, { text: ok ? String(TranscriptionText || '').trim() : null, status: ok ? 'completed' : 'failed' });
    if (vm.ready) await notifyVoicemail(vm.id);
    return vm;
  }

  /** Notify exactly once per voicemail. */
  async function notifyVoicemail(id) {
    const claimed = store.run('UPDATE voicemails SET notified_at = ? WHERE id = ? AND notified_at IS NULL AND ready = 1', new Date().toISOString(), id);
    if (!claimed.changes) return null;
    const vm = store.getVoicemail(id);
    const result = await notifier.voicemail(vm);
    if (store.getSettings().delete_from_twilio) await bestEffortDeleteRecording(vm.recording_sid);
    return result;
  }

  async function autoReply(call, hadVoicemail) {
    const s = store.getSettings();
    if (!s.auto_reply_enabled || !twilio.configured) return null;
    if (s.auto_reply_scope === 'voicemail' && !hadVoicemail) return null;
    if (call.is_spam || ['blocked', 'ditched', 'owner'].includes(call.disposition)) return null;
    const to = normalizePhone(call.from_number);
    if (!to || isAnonymous(to)) return null;
    const contact = call.contact_id ? store.getContact(call.contact_id) : null;
    if (s.auto_reply_contacts_only && !contact) return null;
    if (contact?.action === 'block' || contact?.action === 'ditch') return null;
    const group = contact?.group_id ? store.getGroup(contact.group_id) : null;
    const template = contact?.auto_reply || group?.auto_reply || s.auto_reply_text;
    if (!template) return null;
    const last = store.lastAutoReplyAt(to);
    if (last && Date.now() - new Date(last).getTime() < s.auto_reply_cooldown_hours * 3600e3) return null;
    const body = renderTemplate(template, { callerFirstName: contact?.first_name, ownerName: s.owner_name });
    try {
      await twilio.sendSms(to, body);
      store.logSms('out', 'auto_reply', to, body, 'sent');
    } catch (e) {
      store.logSms('out', 'auto_reply', to, body, `failed: ${e.message}`.slice(0, 200));
      log.error('[auto-reply]', e.message);
    }
    return body;
  }

  /** After a call is over: settle its final disposition, then send missed-call alerts and auto-replies. */
  async function finalizeCall(callSid) {
    const claimed = store.run('UPDATE calls SET finalized_at = ? WHERE call_sid = ? AND finalized_at IS NULL', new Date().toISOString(), callSid);
    if (!claimed.changes) return null;
    let call = store.getCallBySid(callSid);
    const vm = store.get('SELECT id FROM voicemails WHERE call_sid = ? AND ready = 1', callSid);
    let disposition = call.disposition;
    if (vm) disposition = 'voicemail';
    else if (IN_PROGRESS.has(disposition) || disposition === 'voicemail') disposition = call.answered ? 'answered' : 'missed';
    if (disposition !== call.disposition) store.updateCall(callSid, { disposition });
    call = { ...store.getCallBySid(callSid), contact_name: call.contact_id ? store.getContact(call.contact_id)?.name : null };

    if (disposition === 'missed') await notifier.call(call, 'missed');
    if (disposition === 'blocked' || disposition === 'ditched') await notifier.call(call, 'blocked');
    if (disposition === 'missed' || disposition === 'voicemail') await autoReply(call, disposition === 'voicemail');
    return call;
  }

  function callEnded(callSid) {
    store.run('UPDATE calls SET ended_at = COALESCE(ended_at, ?) WHERE call_sid = ?', new Date().toISOString(), callSid);
    if (config.finalizeDelayMs <= 0) return background(() => finalizeCall(callSid));
    return null;
  }

  function removeVoicemailFiles(vm) {
    if (vm?.audio_file) fs.rmSync(path.join(vmDir, vm.audio_file), { force: true });
  }

  async function retranscribe(id) {
    const vm = store.getVoicemail(id);
    if (!vm?.audio_file) throw Object.assign(new Error('voicemail audio not available'), { status: 404 });
    if (!transcriber.configured) throw Object.assign(new Error('Set OPENAI_API_KEY to use Whisper transcription'), { status: 400 });
    store.updateVoicemail(id, { transcript_status: 'pending' });
    return whisper(store.getVoicemail(id));
  }

  /** Periodic housekeeping. Safe to run any time; every step is idempotent. */
  async function sweep(now = Date.now()) {
    const iso = (ms) => new Date(ms).toISOString();

    // Calls that ended a while ago (or never told us they ended) get finalized.
    const due = store.all(`SELECT call_sid FROM calls WHERE finalized_at IS NULL AND (
        (ended_at IS NOT NULL AND ended_at <= ?) OR created_at <= ?)`,
    iso(now - config.finalizeDelayMs), iso(now - 30 * 60e3));
    for (const { call_sid } of due) await finalizeCall(call_sid);

    // Recordings we failed to download: try again for a few hours.
    const stuck = store.all(`SELECT * FROM voicemails WHERE ready = 0 AND call_sid IS NOT NULL AND created_at <= ? AND created_at >= ?`,
      iso(now - 20e3), iso(now - 6 * 3600e3));
    for (const vm of stuck) {
      try {
        const updated = await downloadAudio(vm);
        if (transcriptionMode() === 'whisper') await whisper(updated);
      } catch (e) { log.warn('[sweep] still cannot download', vm.recording_sid, e.message); }
    }

    // Notify for voicemails whose transcript never showed up.
    const late = store.all(`SELECT id FROM voicemails WHERE ready = 1 AND notified_at IS NULL AND (transcript_status != 'pending' OR created_at <= ?)`,
      iso(now - config.transcriptWaitMs));
    for (const { id } of late) {
      store.run(`UPDATE voicemails SET transcript_status = 'failed' WHERE id = ? AND transcript_status = 'pending'`, id);
      await notifyVoicemail(id);
    }

    // Empty old trash.
    const days = store.getSettings().trash_retention_days;
    if (days > 0) {
      const old = store.all(`SELECT * FROM voicemails WHERE folder = 'trash' AND trashed_at <= ?`, iso(now - days * 864e5));
      for (const vm of old) { removeVoicemailFiles(vm); store.run('DELETE FROM voicemails WHERE id = ?', vm.id); }
    }
  }

  async function forwardSms({ from, body }) {
    return notifier.inboundSms({ from, body });
  }

  return {
    forwardSms, background, idle, handleRecording, handleTwilioTranscript, notifyVoicemail, finalizeCall, callEnded,
    autoReply, sweep, retranscribe, removeVoicemailFiles, bestEffortDeleteRecording, vmDir, greetingDir,
  };
}

module.exports = { createService, MIN_MESSAGE_SECONDS };
