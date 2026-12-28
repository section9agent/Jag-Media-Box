#!/bin/sh
# Builds jagcore for one or more targets with the zig C compiler (pip install ziglang).
#   ./build.sh linux-x64 win32-x64 darwin-arm64 darwin-x64
set -e
cd "$(dirname "$0")"
ZIG="${ZIG:-python3 -m ziglang}"
[ $# -eq 0 ] && set -- linux-x64
V=virtualjaguar
INC="-I$V -I$V/src -I$V/src/core -I$V/src/tom -I$V/src/jerry -I$V/src/cd -I$V/src/bios -I$V/src/m68000 -I$V/src/debug -I$V/libretro-common/include -I$V/deps/libchdr/include -I$V/deps/libchdr/deps/lzma-25.01/include -I$V/deps/libchdr/deps/miniz-3.1.1 -I$V/deps/libchdr/deps/zstd-1.5.7"
for T in "$@"; do
  SIMD=scalar; SIMDF=""
  case $T in
    linux-x64) Z=x86_64-linux-gnu.2.28; X=""; L="-ldl -lm -lpthread"; SIMD=sse2; SIMDF="-DBLITTER_SIMD_SSE2 -msse2";;
    win32-x64) Z=x86_64-windows-gnu; X=.exe; L="-lws2_32 -lshell32"; SIMD=sse2; SIMDF="-DBLITTER_SIMD_SSE2 -msse2";;
    darwin-arm64) Z=aarch64-macos; X=""; L=""; SIMD=neon; SIMDF="-DBLITTER_SIMD_NEON";;
    darwin-x64) Z=x86_64-macos; X=""; L=""; SIMD=sse2; SIMDF="-DBLITTER_SIMD_SSE2 -msse2";;
  esac
  O=obj/$T; mkdir -p "$O" "../bin/$T"
  CF="-target $Z -O3 -DNDEBUG -fomit-frame-pointer -fno-strict-aliasing -fwrapv -fno-sanitize=all -w $INC -D__LIBRETRO__ -DINLINE=inline $SIMDF"
  SRC="$V/libretro.c $(ls $V/src/*/*.c $V/src/bios/budboot/*.c | grep -v 'blitter_simd_\|_test') $V/src/tom/blitter_simd_$SIMD.c"
  for f in compat/compat_strcasestr encodings/encoding_utf compat/compat_snprintf compat/compat_strl compat/compat_posix_string compat/fopen_utf8 streams/file_stream streams/file_stream_transforms string/stdstring vfs/vfs_implementation file/file_path file/file_path_io time/rtime; do SRC="$SRC $V/libretro-common/$f.c"; done
  for s in $SRC; do o="$O/$(echo "$s" | tr '/' '_').o"; [ "$o" -nt "$s" ] || echo "$ZIG cc $CF -std=gnu99 -c $s -o $o"; done > $O/jobs
  [ "$O/chd.o" -nt $V/deps/libchdr/unity.c ] || echo "$ZIG cc $CF -D_7ZIP_ST -DMINIZ_DEFLATE_APIS -DWANT_RAW_DATA_SECTOR=1 -DWANT_SUBCODE=1 -DVERIFY_BLOCK_CRC=1 -std=gnu99 -c $V/deps/libchdr/unity.c -o $O/chd.o" >> $O/jobs
  echo "$ZIG cc $CF -std=gnu99 -c src/jagcore.c -o $O/jagcore.o" >> $O/jobs
  for s in ancient/src/*.cpp ancient/src/common/*.cpp src/unpack.cpp; do o="$O/$(echo "$s" | tr '/' '_').o"; [ "$o" -nt "$s" ] || echo "$ZIG c++ -target $Z -O2 -std=c++17 -fno-sanitize=all -w -Iancient/api -Iancient/api/ancient -Iancient/src -c $s -o $o"; done >> $O/jobs
  xargs -P "${JOBS:-4}" -I{} sh -c '{}' < $O/jobs
  $ZIG c++ -target $Z -s $O/*.o $L -o ../bin/$T/jagcore$X
  rm -f ../bin/$T/*.lib
  ls -l ../bin/$T/
done
