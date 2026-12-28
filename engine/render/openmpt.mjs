// Tracker modules are played by libopenmpt (BSD licence), the reference module player.
import factory from '../vendor/libopenmpt.mjs';
let lib;
const load = async () => (lib ??= await factory());
const cstr = (L, s) => { const p = L._malloc(s.length + 1); for (let i = 0; i < s.length; i++) L.HEAPU8[p + i] = s.charCodeAt(i); L.HEAPU8[p + s.length] = 0; return p; };

async function open(buf) {
  const L = await load();
  const p = L._malloc(buf.length); L.HEAPU8.set(buf, p);
  const m = L._openmpt_module_create_from_memory(p, buf.length, 0, 0, 0);
  L._free(p);
  return m ? { L, m, close: () => L._openmpt_module_destroy(m) } : null;
}
const meta = (L, m, key) => { const k = cstr(L, key), r = L._openmpt_module_get_metadata(m, k); L._free(k); const s = L.UTF8ToString(r); L._openmpt_free_string?.(r); return s; };

/** null when libopenmpt doesn't accept the data as a module */
export async function probe(buf) {
  const h = await open(buf); if (!h) return null;
  try {
    const { L, m } = h;
    return { title: meta(L, m, 'title').trim(), type: meta(L, m, 'type_long') || meta(L, m, 'type'), tracker: meta(L, m, 'tracker'),
      duration: L._openmpt_module_get_duration_seconds(m), channels: L._openmpt_module_get_num_channels(m), warnings: meta(L, m, 'warnings') };
  } finally { h.close(); }
}
export async function render(buf, { rate = 44100, maxSeconds = 900 } = {}) {
  const h = await open(buf); if (!h) throw new Error('This module is damaged: the player would not load it.');
  const { L, m } = h, N = 4096, l = L._malloc(N * 4), r = L._malloc(N * 4), out = [];
  let total = 0;
  try {
    L._openmpt_module_set_repeat_count(m, 0);
    L._openmpt_module_set_render_param(m, 2, 70);  // Amiga songs are hard left/right: narrow that a little
    while (total < maxSeconds * rate) {
      const n = L._openmpt_module_read_float_stereo(m, rate, N, l, r); if (!n) break;
      const a = L.HEAPF32.subarray(l >> 2, (l >> 2) + n), b = L.HEAPF32.subarray(r >> 2, (r >> 2) + n), c = new Int16Array(n * 2);
      for (let i = 0; i < n; i++) { c[i * 2] = Math.max(-1, Math.min(1, a[i])) * 32767; c[i * 2 + 1] = Math.max(-1, Math.min(1, b[i])) * 32767; }
      out.push(c); total += n;
    }
  } finally { L._free(l); L._free(r); h.close(); }
  const pcm = new Int16Array(total * 2); let o = 0; for (const c of out) { pcm.set(c, o); o += c.length; }
  return { rate, channels: 2, pcm };
}
