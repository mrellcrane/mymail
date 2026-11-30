'use strict';

/**
 * Special Information Tones: the three rising beeps before "the number you have dialed is not in service".
 * Autodialers listen for these and mark the number as dead. This is how YouMail's "ditch" trick works.
 * Returns an 8kHz 16-bit mono PCM WAV buffer.
 */
function sitToneWav() {
  const rate = 8000;
  const tones = [
    [913.8, 0.274],
    [1370.6, 0.274],
    [1776.7, 0.380],
  ];
  const gap = 0.02;
  const total = tones.reduce((s, [, d]) => s + d + gap, 0) + 0.4; // trailing silence
  const n = Math.round(total * rate);
  const pcm = Buffer.alloc(n * 2);
  let i = 0;
  for (const [freq, dur] of tones) {
    const len = Math.round(dur * rate);
    for (let k = 0; k < len; k++, i++) {
      const fade = Math.min(1, k / 40, (len - k) / 40); // avoid clicks
      pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * k) / rate) * 0.5 * 32767 * fade), i * 2);
    }
    i += Math.round(gap * rate);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

module.exports = { sitToneWav };
