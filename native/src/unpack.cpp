// Finds blocks packed with known 16-bit era packers (RNC ProPack, Pack-Ice, PowerPacker, Atomik...)
// anywhere in a file. Uses "ancient" by Teemu Suutari (BSD 2-clause).
#include <ancient/ancient.hpp>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>
#include "lh5.hpp"
// Packers used on the ST, Amiga, Falcon and Jaguar whose data opens with a clear label. The library knows weaker
// ones too, but in a big ROM those match by accident thousands of times.
static bool labelled(const uint8_t *p)
{
	static const char *sig[] = { "RNC\x01", "RNC\x02", "ICE!", "Ice!", "TMM!", "TSM!", "SHE!", "PP11", "PP20", "PX20", "ATM5", "Atm5", "ATOM", "LSD!", "AU5!", "FIRE", "JEK!", "MSPK", "XPKF", "IMP!", "ATN!", "CrM!", "CrM2", "Crm!", "Crm2", "S404", "MMCM", "LZH!", "Fgsd", "TPWM", "ARTM", "BeEp" };
	for (const char *s : sig) if (!memcmp(p, s, 4)) return true;
	return false;
}
extern "C" int unpack_scan(const char *in, const char *outdir)
{
	std::ifstream f(in, std::ios::binary);
	std::vector<uint8_t> d((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
	printf("["); int n = 0;
	for (size_t o = 0; o + 16 < d.size(); o++) {
		if (o + 40 < d.size() && !d[o]) {                                  // u32 unpacked size, then LHA's -lh5- stream with no other label (Double Dragon V, Troy Aikman)
			size_t want = size_t(d[o + 1]) << 16 | d[o + 2] << 8 | d[o + 3]; unsigned nt = d[o + 6] >> 3;
			if (want >= 128 && want <= (2u << 20) && nt && nt < 20 && (d[o + 4] || d[o + 5] > 15)) {
				Lh5 z(d.data() + o + 4, d.size() - o - 4); z.get(16); std::vector<uint8_t> raw;
				if (z.tables() && z.T.only < 0 && z.C.only < 0) { Lh5 y(d.data() + o + 4, d.size() - o - 4); if (y.run(raw, want) && y.used() * 60 > want && y.used() < want + want / 8 + 64) {
					char name[32]; snprintf(name, sizeof name, "unpacked_%08zx.bin", o); std::ofstream w(std::string(outdir) + "/" + name, std::ios::binary); w.write(reinterpret_cast<const char*>(raw.data()), raw.size());
					printf("%s{\"offset\":%zu,\"packed\":%zu,\"size\":%zu,\"name\":\"LHA -lh5-\",\"file\":\"%s\",\"checksum\":true}", n++ ? "," : "", o, y.used() + 4, raw.size(), name); o += y.used() + 3; continue; } }
			}
		}
		if (!labelled(d.data() + o)) continue;
		if (!memcmp(d.data() + o, "PP20", 4) && o >= 4 && d[o + 4] >= 7 && d[o + 4] <= 13 && d[o + 7] >= 9 && d[o + 7] <= 15) {   // PowerPacker files are read from their end, so the length has to come from the game: it sits in front (Soccer Kid)
			size_t len = size_t(d[o - 4]) << 24 | d[o - 3] << 16 | d[o - 2] << 8 | d[o - 1]; bool ok = false;
			for (size_t want : { len, len + 4, len > 4 ? len - 4 : 0 }) if (!ok && want >= 32 && want <= d.size() - o) try {
				ancient::Decompressor dec(d.data() + o, want, true, true); auto raw = dec.decompress(true); if (raw.size() < 256) continue;
				char name[32]; snprintf(name, sizeof name, "unpacked_%08zx.bin", o); std::ofstream w(std::string(outdir) + "/" + name, std::ios::binary); w.write(reinterpret_cast<const char*>(raw.data()), raw.size());
				printf("%s{\"offset\":%zu,\"packed\":%zu,\"size\":%zu,\"name\":\"PowerPacker 2.0\",\"file\":\"%s\",\"checksum\":true}", n++ ? "," : "", o, want, raw.size(), name); o += want - 1; ok = true;
			} catch (const std::exception &) { }
			if (ok) continue;
		}
		bool rnc = !memcmp(d.data() + o, "RNC\x01", 4) && !d[o + 4] && !d[o + 8] && d.size() - o > 40;   // its scan step turns some good ones away
		if (!rnc && !ancient::Decompressor::scan(d.data() + o, d.size() - o)) continue;
		// Second try, for RNC only: some cartridges hold blocks whose checksum doesn't match although they unpack to the last byte.
		for (int loose = 0; loose < 2; loose++) try {
			if (loose && memcmp(d.data() + o, "RNC\x01", 4)) break;
			size_t left = d.size() - o, cap = ancient::Decompressor::getMaxPackedSize(); if (left > cap) left = cap;
			std::vector<uint8_t> copy; const uint8_t *in = d.data() + o;
			if (loose) { size_t want = 18 + (size_t(in[8]) << 24 | in[9] << 16 | in[10] << 8 | in[11]); if (want > left || want < 40) break; copy.assign(in, in + want); copy.resize(want + 8); copy[0] = copy[1] = copy[2] = '.'; size_t p = want - 18 + 8; copy[8] = p >> 24; copy[9] = p >> 16; copy[10] = p >> 8; copy[11] = p; in = copy.data(); left = want + 8; }   // a little room to read ahead at the end
			ancient::Decompressor dec(in, left, false, !loose);
			auto rs = dec.getRawSize(); if (rs && *rs > (16u << 20)) break;
			auto raw = dec.decompress(!loose);
			if (raw.size() < 256) break;
			char name[32]; snprintf(name, sizeof name, "unpacked_%08zx.bin", o);
			std::ofstream w(std::string(outdir) + "/" + name, std::ios::binary);
			w.write(reinterpret_cast<const char*>(raw.data()), raw.size());
			std::string nm = loose ? "RNC1: Rob Northen RNC1 Compressor" : dec.getName(); for (auto &c : nm) if (c == '"' || c == '\\') c = ' ';
			auto ps = dec.getPackedSize(); if (loose && ps) *ps -= 8;
			printf("%s{\"offset\":%zu,\"packed\":%zu,\"size\":%zu,\"name\":\"%s\",\"file\":\"%s\",\"checksum\":%s}", n++ ? "," : "", o, ps ? *ps : 0, raw.size(), nm.c_str(), name, loose ? "false" : "true");
			if (ps && *ps > 4) o += *ps - 1;   // some games pack blocks back to back, odd addresses included
			break;
		} catch (const std::exception &) { }
	}
	printf("]\n");
	return 0;
}
