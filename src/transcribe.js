'use strict';
const fs = require('node:fs');
const path = require('node:path');

/**
 * Transcribe with any OpenAI-compatible speech-to-text endpoint
 * (OpenAI Whisper, Groq, a local faster-whisper server, etc).
 */
function createTranscriber(cfg, { fetchImpl = globalThis.fetch } = {}) {
  return {
    configured: Boolean(cfg.apiKey),
    async transcribe(file) {
      if (!cfg.apiKey) throw new Error('No transcription API key configured (OPENAI_API_KEY)');
      const form = new FormData();
      const type = file.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg';
      form.append('file', new Blob([fs.readFileSync(file)], { type }), path.basename(file));
      form.append('model', cfg.model);
      form.append('response_format', 'json');
      const res = await fetchImpl(`${cfg.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        body: form,
      });
      if (!res.ok) throw new Error(`transcription failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return String(data.text || '').trim();
    },
  };
}

module.exports = { createTranscriber };
