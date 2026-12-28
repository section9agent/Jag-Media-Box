# Jag Media Box: start here

Desktop program (Electron, plain JavaScript, no framework, no bundler) that opens an Atari Jaguar cartridge dump or Jaguar CD image, recognises how the game stores its music, plays it, and saves it. It also plays and saves Cinepak videos. Version 1.4.2. It was called Jaguar Music Extractor until 1.4.1, handed over on 2026-12-27.

Read `docs/HANDOFF.md` for what is done, what is unproven and what is still open. `docs/research-notebook.md` explains every music and disc format, with findings tagged Confirmed, Inferred or Open. `README.md` is the user's manual.

## Commands

- `npm install`, then `npm start`. If Electron complains that it isn't installed, run `node node_modules/electron/install.js` once.
- `npm test`: makes its own cartridges and discs, needs no games, takes about a minute.
- `node engine/cli.mjs "game.j64" --save out --run 90`: the engine with no window. `--json` prints the findings, `DEBUG=1` prints stack traces.
- `node test/app.mjs <electron program> <picture folder> <game file> [second game]`: drives the real window and takes pictures. Set `PACKED=1` for a packaged build.
- `native/build.sh linux-x64 win32-x64`: rebuilds the helper in `bin/`. Needs `pip install ziglang` and a POSIX shell. Ready-made helpers for both platforms are included, so skip this unless `native/` changes. On Linux and Mac, `chmod +x bin/*/jagcore` if the zip lost the flag.
- `npm run package`: makes the Windows installer and zip and the Linux tar.gz in `dist/`. Name one platform to make only that: `npm run package -- win32-x64`. Needs `makensis` (NSIS), `zip` and `tar`. `dist/` is never committed.

## Where things are

- `app/`: `main.mjs` opens the window, `worker.mjs` runs the engine in its own process, `ui.js` and `video.js` are the window (MP4s are encoded there).
- `engine/index.mjs`: the `Session` class: open, listen, film, save, runGame, scanMemory. Everything goes through it.
- `engine/scan/`: one file per music format, each finds songs in a block of bytes. `engine/render/`: the players. `engine/disc.mjs`: disc images and sessions. `engine/weave.mjs`, `scan/stream.mjs`: songs woven into one CD track.
- `tools/`: `package.mjs` makes the packages, `installer.nsi` is the Windows installer.
- `native/`: the `jagcore` helper: Virtual Jaguar (emulator), CHD reader and the "ancient" unpackers.
- The version number lives in both `package.json` and `engine/index.mjs`.

## Rules

- Never put game files, BIOS files or music taken from games in this folder, a commit or a package.
- The whole program is GPL-3.0-or-later, because Virtual Jaguar is inside. Keep `LICENSE` and `licences/`.
- The program stays off the network. `app/main.mjs` blocks it on purpose.
- Say "guess" where it is a guess. A match counts as proven only when it was compared with the running game.
- A new format gets a home-made test in `test/`, not real game data.
