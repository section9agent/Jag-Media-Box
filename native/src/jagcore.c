/*
 * jagcore - native helper for Jag Media Box.
 *
 *   jagcore run   <image> [options]     run the game headless, record what it plays,
 *                                       dump RAM so music unpacked at run time can be scanned
 *   jagcore live  <image> [options]     same, one frame per request on stdin/stdout (the app's player)
 *   jagcore chd   <in.chd> <out.bin>    unpack a CHD, print its track table as JSON
 *   jagcore unpack <in> <outdir>        find and unpack blocks packed with known packers
 *
 * Copyright (C) 2026. Licensed under the GNU GPL v3 or later: it links the
 * Virtual Jaguar libretro core (GPLv3). See LICENSE.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdarg.h>
#include <stdbool.h>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#include <locale.h>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#endif
#include "libretro.h"
#include "libchdr/chd.h"

extern uint8_t *jaguarMainRAM;
extern uint8_t DSPReadByte(uint32_t offset, uint32_t who);
extern uint32_t DSPReadLong(uint32_t offset, uint32_t who);
int unpack_scan(const char *in, const char *outdir);

#define RATE 48000
#define RAMSIZE 0x200000

/* ---- options the core asks for ---- */
static struct { char key[64]; char val[64]; } opts[32];
static int nopts;
static char sysdir[4096] = ".";
static char savedir[4096] = ".";
static int verbose;

static void set_opt(const char *k, const char *v)
{
   int i;
   for (i = 0; i < nopts; i++) if (!strcmp(opts[i].key, k)) break;
   if (i == 32) return;
   snprintf(opts[i].key, 64, "%s", k); snprintf(opts[i].val, 64, "%s", v);
   if (i == nopts) nopts++;
}

static void log_cb(enum retro_log_level level, const char *fmt, ...)
{
   va_list ap;
   if (!verbose && level < RETRO_LOG_WARN) return;
   va_start(ap, fmt); vfprintf(stderr, fmt, ap); va_end(ap);
}

static enum retro_pixel_format pixfmt = RETRO_PIXEL_FORMAT_0RGB1555;

static bool env_cb(unsigned cmd, void *data)
{
   switch (cmd)
   {
   case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
      ((struct retro_log_callback *)data)->log = log_cb; return true;
   case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
      pixfmt = *(enum retro_pixel_format *)data; return true;
   case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
      *(const char **)data = sysdir; return true;
   case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
      *(const char **)data = savedir; return true;
   case RETRO_ENVIRONMENT_GET_VARIABLE:
   {
      struct retro_variable *v = (struct retro_variable *)data;
      int i;
      for (i = 0; i < nopts; i++)
         if (!strcmp(opts[i].key, v->key)) { v->value = opts[i].val; return true; }
      v->value = NULL; return false;
   }
   case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
      *(bool *)data = false; return true;
   case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
      *(unsigned *)data = 0; return true;
   }
   return false;
}

/* ---- audio ---- */
static int16_t *abuf; static size_t acap, alen;   /* samples (not pairs) */
static size_t audio_batch(const int16_t *d, size_t frames)
{
   if (alen + frames * 2 > acap)
   {
      acap = (alen + frames * 2) * 2 + 4096;
      abuf = (int16_t *)realloc(abuf, acap * 2);
   }
   memcpy(abuf + alen, d, frames * 4);
   alen += frames * 2;
   return frames;
}
static void audio_one(int16_t l, int16_t r) { int16_t p[2]; p[0] = l; p[1] = r; audio_batch(p, 1); }

/* ---- video ---- */
static uint8_t *vbuf; static unsigned vw, vh;
static void video_cb(const void *data, unsigned w, unsigned h, size_t pitch)
{
   unsigned x, y;
   if (!data) return;
   if (w != vw || h != vh || !vbuf) { free(vbuf); vbuf = (uint8_t *)malloc((size_t)w * h * 4); vw = w; vh = h; }
   for (y = 0; y < h; y++)
   {
      const uint8_t *s = (const uint8_t *)data + y * pitch;
      uint8_t *o = vbuf + (size_t)y * w * 4;
      for (x = 0; x < w; x++, o += 4)
      {
         if (pixfmt == RETRO_PIXEL_FORMAT_XRGB8888)
         { uint32_t p; memcpy(&p, s + x * 4, 4); o[0] = p >> 16; o[1] = p >> 8; o[2] = p; }
         else
         {
            uint16_t p; memcpy(&p, s + x * 2, 2);
            if (pixfmt == RETRO_PIXEL_FORMAT_RGB565)
            { o[0] = (p >> 8) & 0xF8; o[1] = (p >> 3) & 0xFC; o[2] = p << 3; }
            else { o[0] = (p >> 7) & 0xF8; o[1] = (p >> 2) & 0xF8; o[2] = p << 3; }
         }
         o[3] = 255;
      }
   }
}

/* ---- input: one bitmask of RetroPad buttons ---- */
static uint32_t pad;
static void poll_cb(void) {}
static int16_t state_cb(unsigned port, unsigned dev, unsigned idx, unsigned id)
{
   (void)idx;
   if (port || dev != RETRO_DEVICE_JOYPAD) return 0;
   if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return (int16_t)pad;
   return id < 16 ? (pad >> id) & 1 : 0;
}

static void put32(uint8_t *p, uint32_t v) { p[0] = v; p[1] = v >> 8; p[2] = v >> 16; p[3] = v >> 24; }

static void wav_header(FILE *f, uint32_t bytes)
{
   uint8_t h[44];
   memcpy(h, "RIFF", 4); put32(h + 4, bytes + 36); memcpy(h + 8, "WAVEfmt ", 8); put32(h + 16, 16);
   h[20] = 1; h[21] = 0; h[22] = 2; h[23] = 0; put32(h + 24, RATE); put32(h + 28, RATE * 4);
   h[32] = 4; h[33] = 0; h[34] = 16; h[35] = 0; memcpy(h + 36, "data", 4); put32(h + 40, bytes);
   fwrite(h, 1, 44, f);
}

static int core_start(const char *path)
{
   struct retro_game_info gi; struct retro_system_info si;
   uint8_t *data = NULL;
   memset(&gi, 0, sizeof gi); memset(&si, 0, sizeof si);
   retro_set_environment(env_cb);
   retro_set_video_refresh(video_cb);
   retro_set_audio_sample(audio_one);
   retro_set_audio_sample_batch(audio_batch);
   retro_set_input_poll(poll_cb);
   retro_set_input_state(state_cb);
   retro_init();
   gi.path = path;
   {
      FILE *f = fopen(path, "rb"); long n;
      if (!f) { fprintf(stderr, "cannot open %s\n", path); return 0; }
      fseek(f, 0, SEEK_END); n = ftell(f); rewind(f);
      if (n > 0 && n <= 16 * 1024 * 1024)
      {
         data = (uint8_t *)malloc(n);
         if (fread(data, 1, n, f) != (size_t)n) { fclose(f); return 0; }
         gi.data = data; gi.size = n;
      }
      fclose(f);
   }
   return retro_load_game(&gi);
}

static uint32_t dsp_hash(void)
{
   uint32_t h = 2166136261u, a;
   /* first 1 KB: vectors and the start of the driver code. Data lives higher up. */
   for (a = 0xF1B000; a < 0xF1B400; a += 4) { h ^= DSPReadLong(a, 0); h *= 16777619u; }
   return h;
}

extern uint32_t *sclk, *smode, tomTimerPrescaler, tomTimerDivider; void JERRYTimerSettings(uint32_t t[4]);
static void dump_ram(const char *dir, unsigned frame)
{
   uint32_t t[4];
   char p[4600]; FILE *f; uint32_t a;
   snprintf(p, sizeof p, "%s/ram_%06u.bin", dir, frame);
   if ((f = fopen(p, "wb"))) { fwrite(jaguarMainRAM, 1, RAMSIZE, f); fclose(f); }
   snprintf(p, sizeof p, "%s/dsp_%06u.bin", dir, frame);
   if ((f = fopen(p, "wb"))) { for (a = 0xF1B000; a < 0xF1D000; a++) fputc(DSPReadByte(a, 0), f); fclose(f); }
   snprintf(p, sizeof p, "%s/regs_%06u.json", dir, frame); JERRYTimerSettings(t);
   if ((f = fopen(p, "w"))) { fprintf(f, "{\"timer1\":[%u,%u],\"timer2\":[%u,%u],\"sclk\":%u,\"smode\":%u,\"tom\":[%u,%u]}\n", t[0], t[1], t[2], t[3], *sclk & 0xFF, *smode, tomTimerPrescaler, tomTimerDivider); fclose(f); }
}

/* Button script for unattended runs: nudge past title screens and menus. */
static uint32_t auto_pad(unsigned f, unsigned start)
{
   static const uint8_t seq[] = { RETRO_DEVICE_ID_JOYPAD_B, RETRO_DEVICE_ID_JOYPAD_A, RETRO_DEVICE_ID_JOYPAD_Y,
                                  RETRO_DEVICE_ID_JOYPAD_START, RETRO_DEVICE_ID_JOYPAD_B, RETRO_DEVICE_ID_JOYPAD_A };
   unsigned t;
   if (f < start) return 0;
   t = f - start;
   if (t % 240 < 8) return 1u << seq[(t / 240) % 6];
   return 0;
}

static int cmd_run(int argc, char **argv)
{
   const char *img = argv[2], *wav = NULL, *dump = NULL;
   unsigned frames = 3600, f, every = 600, press = 0; int i;
   FILE *w = NULL; uint32_t bytes = 0; int64_t sum = 0; int peak = 0, n = 0;
   for (i = 3; i < argc; i++)
   {
      if (!strcmp(argv[i], "--wav") && i + 1 < argc) wav = argv[++i];
      else if (!strcmp(argv[i], "--dump") && i + 1 < argc) dump = argv[++i];
      else if (!strcmp(argv[i], "--dump-every") && i + 1 < argc) every = atoi(argv[++i]);
      else if (!strcmp(argv[i], "--frames") && i + 1 < argc) frames = atoi(argv[++i]);
      else if (!strcmp(argv[i], "--press-from") && i + 1 < argc) press = atoi(argv[++i]);
   }
   if (!core_start(img)) { printf("{\"error\":\"the emulator refused this image\"}\n"); return 1; }
   if (wav && !(w = fopen(wav, "wb"))) return 1;
   if (w) wav_header(w, 0);
   for (f = 0; f < frames; f++)
   {
      size_t k;
      pad = press ? auto_pad(f, press) : 0;
      alen = 0;
      retro_run();
      for (k = 0; k < alen; k++) { int v = abuf[k]; if (v < 0) v = -v; if (v > peak) peak = v; sum += (int64_t)v * v; }
      n += (int)alen;
      if (w && alen) { fwrite(abuf, 2, alen, w); bytes += (uint32_t)alen * 2; }
      if (dump && every && f && f % every == 0) dump_ram(dump, f);
      if (f % 60 == 59)
      {
         printf("{\"t\":%u,\"peak\":%d,\"power\":%lld,\"dsp\":\"%08x\"}\n", (f + 1) / 60, peak,
                (long long)(n ? sum / n : 0), dsp_hash());
         fflush(stdout); peak = 0; sum = 0; n = 0;
      }
   }
   if (dump) dump_ram(dump, frames);
   if (w) { fseek(w, 0, SEEK_SET); wav_header(w, bytes); fclose(w); }
   return 0;
}

/* Lock-step protocol. Request: 8 bytes = u32 pad mask, u32 command (0 run a frame, 1 RAM dump, 2 quit, 3 reset).
 * Reply to 0: "JGFR", u32 width, u32 height, u32 sample pairs, RGBA pixels, s16le stereo.
 * Reply to 1: "JGRM", u32 bytes, main RAM followed by DSP RAM. */
static int cmd_live(char **argv)
{
   uint8_t rq[8], hd[16]; uint32_t a;
   if (!core_start(argv[2])) return 1;
   while (fread(rq, 1, 8, stdin) == 8)
   {
      uint32_t c = rq[4];
      pad = rq[0] | rq[1] << 8 | rq[2] << 16;
      if (c == 2) break;
      if (c == 3) retro_reset();
      if (c == 1)
      {
         memcpy(hd, "JGRM", 4); put32(hd + 4, RAMSIZE + 0x2000); fwrite(hd, 1, 8, stdout);
         fwrite(jaguarMainRAM, 1, RAMSIZE, stdout);
         for (a = 0xF1B000; a < 0xF1D000; a++) fputc(DSPReadByte(a, 0), stdout);
      }
      else
      {
         alen = 0; retro_run();
         memcpy(hd, "JGFR", 4); put32(hd + 4, vbuf ? vw : 0); put32(hd + 8, vbuf ? vh : 0); put32(hd + 12, (uint32_t)(alen / 2));
         fwrite(hd, 1, 16, stdout);
         if (vbuf) fwrite(vbuf, 4, (size_t)vw * vh, stdout);
         if (alen) fwrite(abuf, 2, alen, stdout);
      }
      fflush(stdout);
   }
   return 0;
}

static int cmd_chd(const char *in, const char *out)
{
   chd_file *chd = NULL; const chd_header *h; uint8_t *hunk; FILE *o; uint32_t i, tag; char meta[512]; uint32_t len; uint8_t fl;
   chd_error e = chd_open(in, CHD_OPEN_READ, NULL, &chd);
   if (e != CHDERR_NONE) { printf("{\"error\":\"%s\"}\n", chd_error_string(e)); return 1; }
   h = chd_get_header(chd);
   printf("{\"hunkbytes\":%u,\"unitbytes\":%u,\"meta\":[", h->hunkbytes, h->unitbytes);
   for (i = 0; chd_get_metadata(chd, CHDMETATAG_WILDCARD, i, meta, sizeof meta - 1, &len, &tag, &fl) == CHDERR_NONE; i++)
   {
      uint32_t k; meta[len < sizeof meta - 1 ? len : sizeof meta - 1] = 0;
      printf("%s[\"%c%c%c%c\",\"", i ? "," : "", tag >> 24, (tag >> 16) & 255, (tag >> 8) & 255, tag & 255);
      for (k = 0; meta[k]; k++) if (meta[k] >= 32 && meta[k] < 127 && meta[k] != '"' && meta[k] != '\\') putchar(meta[k]);
      printf("\"]");
   }
   if (!(o = fopen(out, "wb"))) { printf("],\"error\":\"cannot write\"}\n"); return 1; }
   hunk = (uint8_t *)malloc(h->hunkbytes);
   for (i = 0; i < h->totalhunks; i++)
   {
      uint32_t u;
      if ((e = chd_read(chd, i, hunk)) != CHDERR_NONE) { printf("],\"error\":\"hunk %u: %s\"}\n", i, chd_error_string(e)); return 1; }
      for (u = 0; u + 2352 <= h->hunkbytes; u += h->unitbytes) fwrite(hunk + u, 1, 2352, o);
   }
   printf("]}\n"); fclose(o); free(hunk); chd_close(chd);
   return 0;
}

int main(int argc, char **argv)
{
   int i;
#ifdef _WIN32
   {  /* file names with accents: take the real command line as UTF-8, and have fopen read names that way */
      int n = 0; wchar_t **w = CommandLineToArgvW(GetCommandLineW(), &n);
      if (w && n == argc)
         for (i = 0; i < n; i++)
         {
            int k = WideCharToMultiByte(CP_UTF8, 0, w[i], -1, NULL, 0, NULL, NULL); char *u = malloc(k);
            WideCharToMultiByte(CP_UTF8, 0, w[i], -1, u, k, NULL, NULL); argv[i] = u;
         }
      setlocale(LC_CTYPE, ".UTF8");
   }
   _setmode(_fileno(stdin), _O_BINARY); _setmode(_fileno(stdout), _O_BINARY);
#endif
   if (argc < 3) { fprintf(stderr, "usage: jagcore run|live|chd|unpack <file> ...\n"); return 2; }
   /* No Atari firmware is linked in. Carts start through the core's own start-up code,
    * or through the free budboot ROM, or through the user's own BIOS file. */
   set_opt("virtualjaguar_cd_boot_mode", "hle");
   set_opt("virtualjaguar_bios", "disabled");
   set_opt("virtualjaguar_bios_type", "open");
   for (i = 3; i < argc; i++)
   {
      if (!strcmp(argv[i], "--verbose")) verbose = 1;
      else if (!strcmp(argv[i], "--sysdir") && i + 1 < argc) snprintf(sysdir, sizeof sysdir, "%s", argv[++i]);
      else if (!strcmp(argv[i], "--savedir") && i + 1 < argc) snprintf(savedir, sizeof savedir, "%s", argv[++i]);
      else if (!strcmp(argv[i], "--pal")) set_opt("virtualjaguar_pal", "enabled");
      else if (!strcmp(argv[i], "--boot") && i + 1 < argc)
      {
         i++;
         if (!strcmp(argv[i], "open")) set_opt("virtualjaguar_bios", "enabled");
         else if (!strcmp(argv[i], "custom")) { set_opt("virtualjaguar_bios", "enabled"); set_opt("virtualjaguar_bios_type", "custom"); }
      }
   }
   if (!strcmp(argv[1], "run")) return cmd_run(argc, argv);
   if (!strcmp(argv[1], "live")) return cmd_live(argv);
   if (!strcmp(argv[1], "chd") && argc > 3) return cmd_chd(argv[2], argv[3]);
   if (!strcmp(argv[1], "unpack") && argc > 3) return unpack_scan(argv[2], argv[3]);
   return 2;
}
