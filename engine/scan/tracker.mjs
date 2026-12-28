// Finds tracker modules: ProTracker MOD (tagged, untagged, or stripped of samples), XM, S3M, IT and friends.
import { probe, render } from '../render/openmpt.mjs';
import { cleanText, hex, roughness, leaps, reseat } from '../util.mjs';

const TAGS = { 'M.K.': 4, 'M!K!': 4, 'M&K!': 4, 'N.T.': 4, 'FLT4': 4, 'EXO4': 4, '4CHN': 4, 'FLT8': 8, 'EXO8': 8, 'CD81': 8, 'OKTA': 8, 'OCTA': 8, '2CHN': 2, '6CHN': 6, '8CHN': 8 };
for (let i = 10; i <= 32; i++) { TAGS[`${i}CH`] = i; TAGS[`${i}CN`] = i; }

function header(b, o, n = 31) {
  const tail = o + 20 + n * 30;
  if (tail + 130 > b.length) return null;
  const len = b[tail]; if (len < 1 || len > 128) return null;
  const smp = []; let bytes = 0, used = 0;
  for (let i = 0; i < n; i++) {
    const p = o + 20 + i * 30, L = b.readUInt16BE(p + 22) * 2, ls = b.readUInt16BE(p + 26) * 2, ll = b.readUInt16BE(p + 28) * 2;
    if (b[p + 24] > 15 || b[p + 25] > 64) return null;
    if (L && (ls > L + 2 || ls + ll > L + 65536 / 8)) return null;
    if (L > 2) used++;
    smp.push({ L, ls, ll }); bytes += L;
  }
  if (!used) return null;
  let max = 0;
  for (let i = 0; i < 128; i++) { const v = b[tail + 2 + i]; if (v > 127) return null; if (v > max) max = v; }
  return { len, smp, bytes, used, patterns: max + 1, tail };
}
/** Untagged finds only: names are text or zeros, and the samples aren't all the same few sizes. Flat pictures pass every other test. */
function plausible(b, o, n, h) {
  let odd = 0; for (let i = -1; i < n; i++) for (let p = i < 0 ? o : o + 20 + i * 30, e = p + (i < 0 ? 20 : 22); p < e; p++) if (b[p] && b[p] < 32) odd++;
  const sizes = new Set(h.smp.filter((s) => s.L > 2).map((s) => s.L)); return odd <= n && sizes.size >= Math.min(3, h.used);
}
/** Share of pattern cells that make sense, and how many hold notes. */
function patterns(b, o, count, ch, nSmp) {
  let ok = 0, notes = 0, all = 0;
  const end = o + count * ch * 256; if (end > b.length) return null;
  for (let p = o; p < end; p += 4) {
    const per = ((b[p] & 15) << 8) | b[p + 1], s = (b[p] & 0xf0) | (b[p + 2] >> 4);
    all++;
    if (s <= nSmp && (per === 0 || (per >= 27 && per <= 3424))) ok++;
    if (per && s) notes++;
  }
  return { ok: ok / all, notes, end };
}
const ENC = {
  signed: { get: (b, p) => b.readInt8(p), fix: null, text: 'ordinary signed 8-bit samples' },
  unsigned: { get: (b, p) => b[p] - 128, fix: (x) => x ^ 0x80, text: 'unsigned samples, converted so normal players can use them' },
  squared: { get: (b, p) => { const v = b[p] & 127, q = (v * v) >> 7; return b[p] & 128 ? -q : q; }, fix: (x) => { const v = x & 127, q = (v * v) >> 7; return (x & 128 ? -q : q) & 255; }, text: "samples in Atari's squared format, converted so normal players can use them" },
};
/** Work out how the sample bytes are coded by seeing which reading gives the smoothest waves. */
export function sampleCoding(b, start, smp) {
  const score = {}, jumpy = {};
  for (const [k, e] of Object.entries(ENC)) {
    let sum = 0, w = 0, p = start, flat = 0, leap = 0;
    for (const s of smp) {
      const n = Math.min(s.L, b.length - p);
      if (n > 256) { const m = Math.min(n, 6000), q = p + Math.floor((n - m) / 2); const r = roughness((i) => e.get(b, q + i), m); if (r !== null) { sum += r * m; w += m; leap += leaps((i) => e.get(b, q + i), m) * m; } else flat++; }
      p += s.L; if (p >= b.length) break;
    }
    jumpy[k] = w ? leap / w : 9; score[k] = w ? sum / w : flat ? 9 : null;   // nothing but one value repeated: that is filler, not samples
  }
  let best = 'signed';
  if (score.signed !== null) for (const k of ['unsigned', 'squared']) if (jumpy[k] < jumpy.signed * 0.7 && jumpy[k] < jumpy[best]) best = k;
  return { best, score, jumpy, rough: score[best] };
}

/** Imagitec games keep one bank of numbered samples for all songs: offsets, then names, then the samples. The songs only carry the names. */
export function findBanks(b) {
  const out = [];
  for (let o = 0; o + 64 < b.length; o += 2) {
    if (b[o + 4] || b[o + 5]) continue; const N = b.readUInt32BE(o + 4); if (N < 24 || N > 4096 || N & 3 || o + N + 16 > b.length) continue;
    const n = (N - 8) / 4; let prev = b.readUInt32BE(o + 8), ok = prev > N && prev < N + n * 24; if (!ok || prev & 1) continue;
    for (let i = 1; i < n && ok; i++) { const v = b.readUInt32BE(o + 8 + i * 4); if (v < prev || v & 1) ok = false; prev = v; } if (!ok || o + prev > b.length) continue;
    const names = b.toString('latin1', o + N, o + b.readUInt32BE(o + 8)).replace(/\0+$/, '').split('\0'); if (names.length !== n - 1 || names.some((x) => !/^[\x21-\x7e][\x20-\x7e]{0,21}$/.test(x))) continue;
    const map = new Map(); names.forEach((x, i) => map.set(x, [o + b.readUInt32BE(o + 8 + i * 4), o + b.readUInt32BE(o + 12 + i * 4)])); out.push({ o, end: o + prev, map, buf: b }); o += N;
  }
  return out;
}
/** Collect a song's samples from a bank by name; null when they aren't all there at about the right length. */
function fromBank(b, x, bank) {
  const parts = [];
  for (let i = 0; i < x.n; i++) { const L = x.h.smp[i].L; if (L <= 2) { parts.push(Buffer.alloc(L)); continue; } const p = x.o + 20 + i * 30, hit = bank.map.get(cleanText(b.subarray(p, p + 22))); if (!hit || Math.abs(hit[1] - hit[0] - L) > L * 0.36) return null; const d = Buffer.alloc(L); bank.buf.copy(d, 0, hit[0], Math.min(hit[1], hit[0] + L)); parts.push(d); }
  return Buffer.concat(parts);
}
export async function scanModules(src, found) {
  const b = src.buf, hits = [];
  const add = (o, n, ch, tag) => {
    if (o < 0 || hits.some((h) => h.o === o)) return;
    const h = header(b, o, n); if (!h) return;
    const body = h.tail + 130 + (tag ? 4 : 0), pt = patterns(b, body, h.patterns, ch, n);
    if (!tag && !plausible(b, o, n, h)) return;
    // Without a tag to vouch for it, the notes themselves have to look right.
    if (!pt || pt.ok < (tag ? 0.9 : 0.995) || pt.notes < (tag ? 1 : 24) || (!tag && h.used < 2)) return;
    hits.push({ o, n, ch, tag, h, pt, body, title: cleanText(b.subarray(o, o + 20)) });
  };
  for (const [tag, ch] of Object.entries(TAGS)) for (let i = b.indexOf(tag, 0, 'latin1'); i >= 0; i = b.indexOf(tag, i + 1, 'latin1')) add(i - 1080, 31, ch, tag);
  if (src.deep !== false) {
    // Untagged: cheap test first (31 finetune/volume pairs in range), full test after.
    for (let o = 0; o + 1084 <= b.length; o += 2) {
      if (b[o + 44] > 15 || b[o + 45] > 64 || b[o + 74] > 15 || b[o + 75] > 64 || b[o + 104] > 15 || b[o + 105] > 64 || b[o + 134] > 15 || b[o + 135] > 64) continue;
      if (b[o + 950] && b[o + 950] <= 128) { const t = b.toString('latin1', o + 1080, o + 1084); if (!TAGS[t]) { add(o, 31, 4, null); const odd = b.readUInt32BE(o + 1080) !== 0 && !cellOk(o + 1080); if (odd) hits.splice(0, hits.length, ...hits.filter((h) => h.o !== o)); if (!hits.some((h) => h.o === o)) { const n = hits.length; tagless4(o); if (hits.length === n) continue; } } }
      if (b[o + 470] && b[o + 470] <= 128 && !hits.some((h) => o > h.o && o < h.pt.end)) add(o, 15, 4, null);
    }
  }
  function cellOk(p) { const per = ((b[p] & 15) << 8) | b[p + 1], s = (b[p] & 0xf0) | (b[p + 2] >> 4); return s <= 31 && (per === 0 || (per >= 27 && per <= 3424)); }
  function tagless4(o) {                            // same layout, but the four tag bytes were overwritten with something else
    const h = header(b, o, 31); if (!h) return;
    const pt = patterns(b, h.tail + 134, h.patterns, 4, 31);
    if (pt && pt.ok > 0.995 && pt.notes >= 24 && h.used >= 2 && plausible(b, o, 31, h)) hits.push({ o, n: 31, ch: 4, tag: null, blankTag: true, h, pt, body: h.tail + 134, title: cleanText(b.subarray(o, o + 20)) });
  }
  hits.sort((a, c) => a.o - c.o);
  // A "module" that starts inside another one's patterns is an echo, not a find.
  const real = hits.filter((x) => !hits.some((y) => y !== x && x.o > y.o && x.o < y.pt.end && (y.tag || !x.tag)));
  const sig = (x) => x.h.smp.map((s) => s.L).join();
  for (const x of real) {
    const next = real.find((y) => y.o > x.o && y.o < x.pt.end + x.h.bytes);
    const have = Math.min(x.h.bytes, b.length - x.pt.end);
    x.coding = sampleCoding(b, x.pt.end, x.h.smp);
    x.whole = !next && have >= x.h.bytes * 0.98 && (x.coding.rough === null || x.coding.rough < 0.95);
    x.sig = sig(x);
  }
  for (const x of real) {
    const tag = Buffer.from(x.ch === 4 ? 'M.K.' : x.ch < 10 ? `${x.ch}CHN` : `${x.ch}CH`);
    const rebuild = (bank, coding) => {
      const e = ENC[coding].fix, smp = Buffer.from(bank); if (e) for (let i = 0; i < smp.length; i++) smp[i] = e(smp[i]);
      return x.n === 15 ? Buffer.concat([b.subarray(x.o, x.pt.end), smp]) : Buffer.concat([b.subarray(x.o, x.o + 1080), tag, b.subarray(x.body, x.pt.end), smp]);
    };
    let lender = null, module, notes = [];
    const bank0 = (src.banks ??= [b, ...(src.extra || []).map((e) => e.buf)].flatMap(findBanks)).map((k) => ({ k, d: fromBank(b, x, k) })).find((k) => k.d);
    if (bank0) {
      const c = sampleCoding(bank0.d, 0, x.h.smp); module = rebuild(bank0.d, c.best); const info = await probe(module);
      if (info) { found.push({ kind: 'module', format: `ProTracker module, ${x.ch} channels`, title: x.title || info.title, source: src, offset: x.o, size: x.pt.end - x.o, confidence: 'certain', duration: info.duration, ext: '.mod', note: `Its samples come from a bank that all the game's songs share, matched by name.${c.best !== 'signed' ? ` It uses ${ENC[c.best].text}.` : ''}`, original: () => b.subarray(x.o, x.pt.end), converted: () => ({ ext: '.mod', data: module }), render: (o) => render(module, o) }); continue; }
    }
    if (!x.whole) lender = real.find((y) => y.whole && y.sig === x.sig) || null;
    if (!x.whole && !lender) {
      if (!x.tag && (x.h.used < 4 || x.pt.notes < 200 || !/[A-Za-z]{3}/.test(x.title + x.h.smp.map((_, i) => cleanText(b.subarray(x.o + 20 + i * 30, x.o + 42 + i * 30))).join(' ')))) continue;   // no tag, no samples, no names: chance does that too
      found.push({ kind: 'module', format: 'ProTracker song without its samples', title: x.title, source: src, offset: x.o, size: x.pt.end - x.o, confidence: x.tag ? 'certain' : 'likely', playable: false, ext: '.mod',
        note: 'The notes are here but the samples are stored somewhere else, a trick some developers used to share one set of samples between songs. Running the game can often recover them.', original: () => b.subarray(x.o, x.pt.end) });
      continue;
    }
    const holder = x.whole ? x : lender, bank = b.subarray(holder.pt.end, Math.min(b.length, holder.pt.end + holder.h.bytes));
    module = rebuild(bank, holder.coding.best);
    if (lender) notes.push(`Its samples were borrowed from the module at ${hex(lender.o)}, which has the same sample list.`);
    if (!x.tag) notes.push('The usual module tag is missing, so this was found by its structure.');
    if (holder.coding.best !== 'signed') notes.push(`It uses ${ENC[holder.coding.best].text}.`);
    const info = await probe(module); if (!info) continue;
    if (!x.tag) { if (info.duration < 5 || /[^\w\s'"!?.,&#+:()-]/.test(x.title) || (x.title && !/[a-z]{2}/i.test(x.title))) continue; const a = await render(module, { maxSeconds: 20 }); if (!a.pcm.some((v) => v > 300 || v < -300)) continue; }   // chance finds are short, silent or have gibberish for a name
    const plain = x.whole && x.tag && holder.coding.best === 'signed';
    found.push({ kind: 'module', format: `ProTracker module, ${x.ch} channels`, title: x.title || info.title, source: src, offset: x.o, size: x.pt.end - x.o + (x.whole ? x.h.bytes : 0),
      confidence: x.tag && x.whole ? 'certain' : 'likely', duration: info.duration, ext: '.mod', note: notes.join(' '),
      original: () => b.subarray(x.o, x.whole ? Math.min(b.length, x.pt.end + x.h.bytes) : x.pt.end),
      converted: plain ? null : () => ({ ext: '.mod', data: module }), render: (o) => render(src.seats && x.ch === 4 ? reseat(module, ...src.seats) : module, o) });
  }
  await scanOthers(src, found);
}

// ---- other module families, recognised by signature ----
const le16 = (b, p) => b.readUInt16LE(p), le32 = (b, p) => b.readUInt32LE(p);
function xmSize(b) {
  let p = 60 + le32(b, 60); const pats = le16(b, 70), ins = le16(b, 72);
  for (let i = 0; i < pats; i++) p += le32(b, p) + le16(b, p + 7);
  for (let i = 0; i < ins; i++) {
    const n = le16(b, p + 27), hs = le32(b, p); let sh = 40; if (n) sh = le32(b, p + 29) || 40;
    p += hs; let d = 0; for (let s = 0; s < n; s++) { d += le32(b, p); p += sh; } p += d;
  }
  return p;
}
function s3mSize(b) {
  const on = le16(b, 32), inn = le16(b, 34), pn = le16(b, 36); let end = 96 + on + inn * 2 + pn * 2;
  for (let i = 0; i < inn; i++) {
    const p = le16(b, 96 + on + i * 2) * 16; if (!p) continue; end = Math.max(end, p + 80);
    if (b[p] === 1) { const off = ((b[p + 13] << 16) | le16(b, p + 14)) * 16, f = b[p + 31]; end = Math.max(end, off + le32(b, p + 16) * (f & 4 ? 2 : 1) * (f & 2 ? 2 : 1)); }
  }
  for (let i = 0; i < pn; i++) { const p = le16(b, 96 + on + inn * 2 + i * 2) * 16; if (p) end = Math.max(end, p + le16(b, p)); }
  return end;
}
const SIGS = [
  ['Extended Module: ', 0, '.xm', 'FastTracker XM', xmSize], ['SCRM', 44, '.s3m', 'Scream Tracker 3', s3mSize], ['IMPM', 0, '.it', 'Impulse Tracker'],
  ['MMD0', 0, '.med', 'OctaMED', (b) => b.readUInt32BE(4)], ['MMD1', 0, '.med', 'OctaMED', (b) => b.readUInt32BE(4)], ['MMD2', 0, '.med', 'OctaMED', (b) => b.readUInt32BE(4)], ['MMD3', 0, '.med', 'OctaMED', (b) => b.readUInt32BE(4)],
  ['OKTASONG', 0, '.okt', 'Oktalyzer'], ['MTM\x10', 0, '.mtm', 'MultiTracker'], ['!Scream!', 20, '.stm', 'Scream Tracker 2'], ['DBM0', 0, '.dbm', 'DigiBooster Pro'],
  ['D.T.', 0, '.dtm', 'Digital Tracker (Atari Falcon)'], ['DIGI Booster module', 0, '.digi', 'DigiBooster'], ['MAS_UTrack_V00', 0, '.ult', 'UltraTracker'], ['ziRCONia', 0, '.mmcmp', 'packed module'], ['GDM\xfe', 0, '.gdm', 'General Digital Music'],
];
/** Pitfall's way: every sample is a packed file of its own. Finds each by name, or by length, and gives back a whole module, or null. */
export function fromBlocks(mod, blocks) {
  if (mod.length < 1084) return null; const parts = [], h = header(mod, 0); if (!h) return null; const end = 1084 + h.patterns * 1024; if (mod.length < end) return null;
  const plain = (x) => x.toLowerCase().replace(/\.\w+$/, '');
  for (let k = 0; k < h.smp.length; k++) {
    const { L } = h.smp[k]; if (L <= 2) { parts.push(Buffer.alloc(L)); continue; } const name = plain(cleanText(mod.subarray(20 + k * 30, 42 + k * 30))); let best = (name && blocks.find((d) => d.label && plain(d.label) === name && Math.abs(d.length - L) < Math.max(64, L * 0.3))) || null;
    if (!best)
    for (const d of blocks) { const off = Math.abs(d.length - L); if (off <= Math.max(2, L * 0.01) && (!best || off < Math.abs(best.length - L))) best = d; } if (!best) return null;
    parts.push(best.length >= L ? best.subarray(0, L) : Buffer.concat([best, Buffer.alloc(L - best.length)]));
  }
  const bank = Buffer.concat(parts), c = sampleCoding(bank, 0, h.smp); if (c.rough !== null && c.rough > 0.95) return null;
  const e = ENC[c.best].fix, smp = Buffer.from(bank); if (e) for (let i = 0; i < smp.length; i++) smp[i] = e(smp[i]);
  return Buffer.concat([mod.subarray(0, end), smp]);
}
async function scanOthers(src, found) {
  const b = src.buf;
  for (const [sig, at, ext, name, size] of SIGS) for (let i = b.indexOf(sig, 0, 'latin1'); i >= 0; i = b.indexOf(sig, i + 1, 'latin1')) {
    const o = i - at; if (o < 0) continue;
    let end = Math.min(b.length, o + 4 * 1024 * 1024), exact = false;
    if (size) try { const n = size(b.subarray(o, end)); if (n > 128 && o + n <= b.length) { end = o + n; exact = true; } } catch { /* fall back to a generous slice */ }
    const data = b.subarray(o, end); let info = null; try { info = await probe(data); } catch { /* not a module */ }
    if (!info || !(info.duration > 0)) continue;
    found.push({ kind: 'module', format: `${name} module, ${info.channels} channels`, title: info.title, source: src, offset: o, size: end - o, confidence: 'certain', duration: info.duration, ext,
      note: exact ? '' : "Its exact end isn't written in the file, so the saved copy may carry extra bytes after the music.", original: () => data, render: (x) => render(data, x) });
  }
}
