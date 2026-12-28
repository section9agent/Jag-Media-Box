# Jag Media Box

Opens an Atari Jaguar cartridge dump or a Jaguar CD image, works out which music format the game uses, and saves what it finds. If a disc has videos, it plays and saves those too. Everything stays on your computer.

## Start it

- **Windows:** run `Jag-Media-Box-Setup-1.4.2.exe`. It installs for you alone, needs no administrator, and adds a shortcut to the desktop and the Start menu. Or unzip the zip version and open `Jag Media Box.exe`. Windows may warn that it doesn't know the program, because it isn't signed.
- **Steam Deck and Linux:** unpack the archive and run `jag-media-box`. On the Deck, do that in Desktop Mode.

Drop a game on the window. Tick what you want, press ▶ to check it, then **Save**.

## What it opens

| Kind | Files |
| --- | --- |
| Cartridge | .j64 .jag .rom .abs .cof, or a .zip with one inside |
| CD | .cue with .bin (best), .cdi, .chd, .ccd with .img, .mds with .mdf, .nrg |

An .iso can't hold a Jaguar CD, so the program refuses it and says why. The game lives in a second session, and many disc tools quietly leave that out. If yours did, the program tells you.

## What it finds

| Music | Saved as |
| --- | --- |
| Tracker modules (MOD, XM, S3M, IT and others), also with the tag removed or the samples shared | the module, and a WAV |
| Atari's own synth, FULSYN | the score, a MIDI file, and a WAV |
| Songs in one-off formats of about fifteen games, among them *Theme Park*, *Syndicate*, *NBA Jam*, *Wolfenstein 3D*, *Worms*, *Super Burnout*, *Battle Sphere*, *Skyhammer* and *Val d'Isere* | the original data where it is a separate file, a MIDI file or module where one exists, and a WAV |
| Songs from *Ultra Vortek* and *Pinball Fantasies*, which use tracker music in their own wrapping | the original data, a normal module, and a WAV |
| Doom's music | the original data, and a WAV |
| Light Speed Player songs | the song and its samples, and a WAV |
| Cinepak videos, the kind Atari's own tools made for CDs | an MP4 with picture and sound, and the soundtrack as a WAV |
| CD audio in either session | WAV, bit for bit |
| Two songs woven into one CD track, each at half speed | two WAVs at normal speed, plus the track as it is on the disc |
| Several songs streamed side by side in one CD track, as on *Blue Lightning* and *Battlemorph* | one WAV per song, and the song's own bytes |
| MIDI, WAV and AIFF files | the file itself |
| Unlabelled sound | WAV, always marked as a guess |

"How sure" means: **Certain** is a match on the format's own label or structure. **Likely** is a match on structure alone. **A guess** only behaves like sound, so listen before you trust it.

## Videos

Pick a video in the list to see its first picture. ▶ plays it, and a double-click on the picture goes full screen. Saving makes an MP4, twice as wide and tall as the original so every pixel stays crisp. Turn that off in **Settings** if you only want the sound. On Windows the sound inside the MP4 is AAC where Windows offers it, and otherwise Opus. On the Steam Deck it is Opus, which VLC and web browsers play.

## When it finds nothing

Lots of games keep their music packed. **Run the game** starts it in a built-in emulator, searches its memory for unpacked music and records what it plays. **Play it myself** does the same while you play, which is the way to reach later levels.

Some games only start with the console's own BIOS. That file is Atari's, so it isn't included. If you have a dump of yours, choose it in Settings.

## What it can't promise

- 56 different commercial cartridges were tried. Music came out of all of them except *Air Cars*, which only has sound effects. In most games at least one song was compared with the running game, and songs that never came up in those short runs are unchecked. *Zero 5* and *Hyper Force* stay silent in the emulator, so nothing could be compared there.
- About a dozen games only give up their songs, or their instruments, while they run. Use **Run the game** for those. Games that load a new song per level can hold more songs than a short run shows, so play on to later levels to find them.
- Four commercial Jaguar CDs were tried: *Hover Strike*, *Blue Lightning*, *Battlemorph* and *Vid Grid*, as .cdi and .cue images. All four also start in the built-in emulator. The songs of *Hover Strike* match the running game. The woven songs of *Blue Lightning* and *Battlemorph* follow the game's own player code, but the emulator never played them, so they were not compared by ear or by measurement.
- Videos were tried on the same four discs, 56 in all. Eleven of them came up in the emulator and match. Moving pictures in a game's own private format are not recognised, and no cartridge of the 56 has a Cinepak video.
- Atari's synth has twelve kinds of voice. Eleven are played and were compared with the real code running in the emulator. The wavetable voice is left out, and the program says so when a song needs it.
- The simpler layout with two CD-quality songs in one track, one per ear, was only tested on home-made tracks. No real disc with it has turned up yet.
- A game with its own private format shows up as "not recognised". Recording it still works.

## Command line

    node engine/cli.mjs "game.j64" --save music --run 90

## Build it yourself

- `npm install`, then `npm start`.
- `npm run package` makes the Windows installer and zip and the Linux archive in `dist`. It needs NSIS, `zip` and `tar`.
- The helper program in `bin` is built by `native/build.sh linux-x64 win32-x64`, which needs Python with `ziglang`.
- `npm test` makes its own test cartridges and discs and checks every format.

## Licence

GPL version 3 or later, because the emulator inside is Virtual Jaguar. The other parts are listed in `licences`. No Atari BIOS, game or development kit code is included.
