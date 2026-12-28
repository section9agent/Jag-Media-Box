# Handoff, 2026-12-27

## Done

- 56 cartridges tried: 491 songs and 107 pinball jingles. Air Cars has sound effects only. The per-game table, with how well each matched the running game, is in `research-notebook.md`.
- Four CDs tried: Hover Strike, Blue Lightning, Battlemorph, Vid Grid. 56 videos in all.
- Blue Lightning (5 songs) and Battlemorph (15) weave three stereo songs plus effects into one track that the game reads at double speed.
- 1.4.1 fixed the harsh hiss on 11 Battlemorph videos: the film's table names the end of each sound block, not the start.

## Checked for this handoff, on Linux

- `npm test` on this exact folder: 127 right, 0 wrong. Earlier notes say 134 for 1.4.1. The seven missing checks fit the optional `.cdi` test, which only runs when the environment variable `CDI` names a `.cdi` image: each disc image gets seven checks.
- The Linux helper rebuilt from `native/` without errors.
- `npm install` fetched Electron's package but not its program; `node node_modules/electron/install.js` then did.
- Not repeated for this handoff: the window test and the Windows helper build.

## Checked for 1.4.2, on Linux

- `npm test`: 127 right, 0 wrong. The window test passes on the packaged Linux build.
- Under Wine, the Windows installer installs and uninstalls cleanly. The packaged program, run without its window, saves the same files as Linux for a module, a packed module and a CD image, and "Run the game" finishes.
- The window stays blank under Wine 9. So does plain Electron 45.8.2 without our code, so this says nothing about real Windows.

## Not proven

- **The Windows build has never been started on a real PC.** This is the first thing to try.
- The woven songs of Blue Lightning and Battlemorph follow the game's own code or layout, but the emulator never plays them, so nothing was compared. Someone who knows the games should listen.
- Weak matches with the running game: Club Drive (48%), Checkered Flag song 2 (46%), Trevor McFur (59%), Alien vs Predator song 1 (55%).
- Zero 5 and Hyper Force are silent in the emulator, so nothing could be compared.
- 45 of the 56 videos were decoded without errors but not seen in the running game.
- On most cartridges only one or a few songs were compared.

## Open

- `.cdi` images are only tested when you supply one, and `.chd` images have no automated test.
- Power Drive Rally and Hyper Force load songs per level and may hold more than were found.
- SuperCross 3D and Trevor McFur each have two songs that miss an instrument.
- The wavetable voice (type 20) of Atari's synth, FULSYN, isn't played. The program says so when a song needs it.
- The simpler two-songs-in-one-track layout has only met home-made tracks.
- Other Jaguar CDs may use layouts nobody has seen. `scan/stream.mjs` knows the one from Blue Lightning and Battlemorph; Blue Lightning's player has a table with others.
- Videos in a game's private format aren't recognised.

## Making the packages

`npm run package` does it all; see `tools/package.mjs`. It fetches Electron, checks it, puts in our name, icon and files, and packs the result. The programs aren't signed, so Windows warns about them.

## Not in this folder

The finished packages, the extracted music and videos, and the games themselves. Real-game tests need the owner's own copies.

## What the owner has asked for

- Explain findings as you go, in plain English. The research is half the fun.
- When you make test material (sounds, videos, pictures), hand it over at the end.
