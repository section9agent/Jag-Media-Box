// LHA's -lh5- method (Haruhiko Okumura / Haruyasu Yoshizaki's published scheme), as used raw inside several Jaguar cartridges.
// The three code tables at the start of every block have to come out exactly complete, so a chance match is next to impossible.
#pragma once
#include <cstdint>
#include <cstring>
#include <vector>
struct Lh5
{
	const uint8_t *d; size_t n, p = 0; uint64_t acc = 0; int have = 0; bool bad = false;
	struct Tree { uint16_t first[17], count[17], base[17], sym[512]; int only = -1; } T, C, P;
	Lh5(const uint8_t *data, size_t size) : d(data), n(size) {}
	unsigned get(int k) { if (!k) return 0; while (have < k) { if (p >= n + 4) bad = true; acc = acc << 8 | (p < n ? d[p] : 0); p++; have += 8; } have -= k; return (acc >> have) & ((1u << k) - 1); }
	size_t used() const { return p - have / 8; }
	static bool build(Tree &t, const uint8_t *len, int count) {
		unsigned sum = 0; memset(t.count, 0, sizeof t.count); t.only = -1;
		for (int i = 0; i < count; i++) if (len[i]) { if (len[i] > 16) return false; t.count[len[i]]++; sum += 65536u >> len[i]; }
		if (sum != 65536) return false; unsigned code = 0, at = 0;
		for (int l = 1; l <= 16; l++) { t.first[l] = code; t.base[l] = at; for (int i = 0; i < count; i++) if (len[i] == l) t.sym[at++] = i; code = (code + t.count[l]) << 1; }
		return true;
	}
	int sym(const Tree &t) { if (t.only >= 0) return t.only; unsigned c = 0; for (int l = 1; l <= 16; l++) { c = c << 1 | get(1); if (c - t.first[l] < t.count[l] && c >= t.first[l]) return t.sym[t.base[l] + c - t.first[l]]; } bad = true; return 0; }
	bool small(Tree &t, int max, int bits, int special) {
		int k = get(bits); if (!k) { t.only = get(bits); return t.only < max; } if (k > max) return false; uint8_t len[32] = {}; int i = 0;
		while (i < k) { int c = get(3); if (c == 7) while (get(1)) if (++c > 16) return false; len[i++] = c; if (i == special) i += get(2); }
		return i <= max && build(t, len, i);
	}
	bool tables() {
		if (!small(T, 19, 5, 3)) return false; int k = get(9);
		if (!k) { C.only = get(9); if (C.only >= 510) return false; } else {
			if (k > 510) return false; uint8_t len[512] = {}; int i = 0;
			while (i < k && !bad) { int c = sym(T); if (c == 0) i++; else if (c == 1) i += get(4) + 3; else if (c == 2) i += get(9) + 20; else { if (i >= 510) return false; len[i++] = c - 2; } if (i > 510) return false; }
			if (!build(C, len, i)) return false;
		}
		return small(P, 14, 4, -1) && !bad;
	}
	/** Unpacks up to size bytes. False if the stream breaks before that. */
	bool run(std::vector<uint8_t> &out, size_t size) {
		while (out.size() < size) {
			unsigned block = get(16); if (!block || !tables()) return false;
			while (block-- && out.size() < size) { int c = sym(C); if (bad) return false; if (c < 256) { out.push_back(c); continue; } int q = sym(P); size_t back = (q ? (1u << (q - 1)) + get(q - 1) : 0) + 1; if (back > out.size()) return false; for (int k = c - 253; k && out.size() < size; k--) out.push_back(out[out.size() - back]); }
		}
		return !bad;
	}
};
