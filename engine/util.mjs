// Small shared helpers: WAV files, names, statistics.
export const MASTER_CLOCK = 26593900;              // Jaguar system clock in Hz (PAL value; NTSC is 0.01% lower)
export const sclkRate = (sclk) => MASTER_CLOCK / (64 * (sclk + 1));

export const s16 = (x) => (x << 16) >> 16;
export const clamp16 = (x) => (x > 32767 ? 32767 : x < -32768 ? -32768 : x | 0);
export const hex = (n, w = 6) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');

export function safeName(s) {
  let out = String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(out)) out = '_' + out;
  return out.slice(0, 80) || 'untitled';
}
export const cleanText = (buf) => Buffer.from(buf).toString('latin1').replace(/\0.*$/s, '').replace(/[^\x20-\x7e]/g, ' ').trim();

export function wavHeader(rate, channels, bits, bytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE((36 + bytes) >>> 0, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(Math.round(rate), 24);
  h.writeUInt32LE(Math.round(rate) * channels * bits / 8, 28); h.writeUInt16LE(channels * bits / 8, 32);
  h.writeUInt16LE(bits, 34); h.write('data', 36); h.writeUInt32LE(bytes >>> 0, 40);
  return h;
}
/** audio = {rate, channels, pcm: Int16Array} */
export function wav(audio) {
  const d = Buffer.from(audio.pcm.buffer, audio.pcm.byteOffset, audio.pcm.byteLength);
  return Buffer.concat([wavHeader(audio.rate, audio.channels, 16, d.length), d]);
}
export function isSilent(pcm) {
  for (let i = 0; i < pcm.length; i++) if (pcm[i] > 24 || pcm[i] < -24) return false;
  return true;
}
/** How much neighbouring samples jump about, relative to loudness. ~0.02-0.6 for sound, ~1.3 for noise. */
export function roughness(get, n, step = 1) {
  let d = 0, a = 0, p = get(0), m = 0;
  for (let i = 0; i < n; i++) m += get(i * step);
  m /= n || 1;
  for (let i = 1; i < n; i++) { const v = get(i * step); d += Math.abs(v - p); a += Math.abs(v - m); p = v; }
  return a < n * 0.5 ? null : d / a;               // null: silence or a constant, says nothing
}
/** The same idea by energy, so sudden leaps count heavily. Reading 8-bit sound the wrong way makes it leap at every zero crossing. */
export function leaps(get, n) {
  let d = 0, a = 0, m = 0, p = get(0); for (let i = 0; i < n; i++) m += get(i); m /= n || 1;
  for (let i = 1; i < n; i++) { const v = get(i); d += (v - p) ** 2; a += (v - m) ** 2; p = v; } return a ? d / a : null;
}
/** Trim trailing silence, optional fade on the last seconds. */
export function fadeOut(audio, seconds) {
  const n = Math.min(audio.pcm.length, Math.round(seconds * audio.rate) * audio.channels), s = audio.pcm.length - n;
  for (let i = 0; i < n; i++) audio.pcm[s + i] = audio.pcm[s + i] * (1 - i / n);
  return audio;
}
export const seconds = (audio) => audio.pcm.length / audio.channels / audio.rate;
/** Players put voices 1 and 4 of a four-voice module left, 2 and 3 right. A game that does it differently gets its voices moved to match. */
export function reseat(mod, left, right) {
  const out = Buffer.from(mod), end = 1084 + (Math.max(...mod.subarray(952, 1080)) + 1) * 1024, from = [left[0], right[0], right[1], left[1]];
  for (let q = 1084; q + 16 <= Math.min(end, mod.length); q += 16) from.forEach((c, k) => mod.copy(out, q + k * 4, q + c * 4, q + c * 4 + 4));
  return out;
}
