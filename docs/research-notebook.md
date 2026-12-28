# How the Atari Jaguar stores its music

Started Dec 26, 2026. This is the running research notebook for Jag Media Box, called Jaguar Music Extractor until version 1.4.2. It grows as the work goes on.

Each finding carries one of three tags:

- **Confirmed:** I read it in source code or official documentation, or saw it happen.
- **Inferred:** it follows from what I read, but nobody has shown it to me on a real game.
- **Open:** I don’t know yet.

## The short version

- There is no such thing as “the Jaguar music format”. The console has no music chip, so every game brings its own player. **Confirmed**
- Atari did hand developers a ready-made synth and a MIDI converter, so one format does turn up by design. **Confirmed**
- Other games play tracker modules, and Doom has a home-made format of its own. **Confirmed**
- Of the 56 cartridge games you sent, 21 use Atari’s synth and 12 play plain ProTracker music. The rest bring about fifteen players of their own, and Air Cars has no music at all. **Confirmed**
- The odd second session on a Jaguar CD is the game itself, dressed up as audio tracks. Blue Lightning hides its music there, with three song slots and four strings of effects woven into one track. **Confirmed**

## How the Jaguar makes sound

Most consoles of the era had a sound chip that knew what a note was. The Jaguar has a chip called Jerry, which holds a small, fast processor (the DSP), 8 KB of memory for it, and a digital output. That’s the whole orchestra. **Confirmed**

The output fires an interrupt for each sample, thousands of times a second. Each time, the DSP program has to hand over one left value and one right value. If the program is a synth, you hear a synth. If it’s a sample mixer, you hear a tracker. If the programmer went to lunch, you hear nothing. **Confirmed**

Jerry does give the programmer one small gift, a built-in table of eight short waveforms (sine, triangle, noise and a few others) to build synth sounds from. **Confirmed**

This is why one extractor can’t use one trick. The program has to recognise the *player* a game uses, or the shape of the data that player reads.

## Format 1: Atari’s own synth, FULSYN

Atari’s developer kit includes a DSP synth called FULSYN, plus a tool named PARSE that turns a MIDI file into its score format. **Confirmed**

A score is a plain list of pairs, each four bytes plus four bytes:

1. The time at which something happens.
2. What happens, packed into 32 bits: which of 8 voices, which of 32 instruments, a pitch and a volume.

The list ends with the value `7FFFFFFF`. Other events change volume, pan and pitch, or jump back to repeat a section, which is how songs loop. **Confirmed**

Instruments are records of exactly 80 bytes. The first number says which kind of sound it is: simple FM, FM with an envelope, a drawn waveform, or a sample. **Confirmed**

**How to spot it:** times that only go up, paired with events that make sense, for dozens of entries in a row. Random bytes almost never do that. Instruments show up as back-to-back 80 byte records that all start with a legal type number.

**A neat trick inside it:** Atari squeezed 16-bit samples into 8 bits by storing the square root. The player squares each byte on the way out. Quiet parts keep fine detail and loud parts get coarse, where your ears don’t notice. Play such a sample as normal 8-bit audio and it sounds crunchy and wrong. **Confirmed**

## Format 2: tracker modules

You’re right that some Jaguar games use tracker music. A module is a bundle of short samples plus a grid that says when to play each one, straight from the Amiga.

- A programmer who worked on Imagitec’s player describes it as a converted Amiga ProTracker player with 4 music channels and 4 for effects, and names Bubsy, Evolution: Dino Dudes and I-War as users. Defender 2000 had a tweaked version. **Confirmed** on your copies of Bubsy and I-War
- The same person says one shared set of samples could serve many songs, to save cartridge space. I-War does exactly that: nine songs that hold only notes and sample names, and one bank that holds the sounds. **Confirmed**
- Atari Karts uses tracker files. You called it. The cartridge holds twelve ProTracker modules with file names like `WLD1TUNE.MOD`, all packed. **Confirmed**

**How to spot it:** classic modules carry a tag like `M.K.` at byte 1080. Tags can be stripped, so the program also checks whether the 31 sample descriptions and the pattern grid make sense.

## Format 3: Doom

The Jaguar Doom source code is public, which makes this one unusually clear. **Confirmed**

Doom keeps its files in a WAD archive inside the ROM. Songs are lumps with names like `m_e1m1`, and instruments sit between two markers named `inststrt` and `instend`. A song is a stream of tiny commands: wait, start this sample at this pitch, change volume, stop. It mixes at 22,050 samples a second.

## Format 4: Light Speed Player, in modern homebrew

Newer homebrew sometimes converts a module into a compact format called LSP, which throws away the pattern grid and keeps only what the sound hardware needs to be told. It starts with the letters `LSP1`. **Confirmed**

The original module can’t be rebuilt from it, but the song can be played back in full.

## Packed music

Cartridge space was expensive, so games often squash their data. A module inside a packed block is invisible until it’s unpacked. The program looks for blocks made by known packers of that era and unpacks them first.

Atari’s kit also had its own packer, LZJAG. Its files have no label at all, so you can’t spot one by looking. **Confirmed**, and a dead end for scanning. The way round it is to run the game in an emulator, let the game unpack its own music, and then look in memory.

## The CD and its mysterious second session

A normal Jaguar CD has two sessions, like two discs glued together.

- **Session 1** holds ordinary Red Book audio, the same as any music CD. **Confirmed**
- **Session 2** holds the game: code, graphics, video and sound. It’s written to disc as if it were audio tracks, with 2,352 bytes per sector and none of the usual computer CD structure. **Confirmed**

### Why session 2 sounds so strange

Play a session 2 track in an audio player and it reads the game’s data as music at 44.1 kHz, 16-bit stereo. Most of it is noise. But some of that data is real sound, chopped into blocks and slotted between blocks of video.

Three things then go wrong at once:

1. **Wrong speed.** The drive reads session 2 at double speed, about 353,000 bytes a second, and the sound in it is usually stored at a lower rate and quality than CD audio. **Confirmed** for the drive speed and for Atari’s video format, whose default is 8-bit mono at about 22 kHz.
2. **Swapped bytes.** Each pair of bytes sits in the opposite order from the way the game reads it. **Confirmed**
3. **Interleaving.** Audio and video take turns in the stream, so you hear a scrap of sound, a burst of noise, a scrap of sound. **Confirmed** for Atari’s video format

That is one kind of strange. Blue Lightning and Battlemorph point to a second kind.

### Two songs in one track

You described tracks on those two games that sound like two songs at half speed, one in the left ear and one in the right, with no bursts of noise, yet play in stereo in the game. Chopped-up game data can’t sound like that, so my first explanation doesn’t cover it.

This layout would. The disc is read at double speed, and the left and right slots each carry a whole stereo song:

| Moment | Left slot | Right slot |
| --- | --- | --- |
| 1 | Song A, left | Song B, left |
| 2 | Song A, right | Song B, right |
| 3 | Song A, left | Song B, left |
| 4 | Song A, right | Song B, right |

An ordinary player gives each ear one song, spread over twice the time. The game reads twice as fast, keeps one slot and ignores the other, and gets one song at normal CD quality. It could also switch songs instantly, with no waiting for the drive.

- **Your observation:** what the tracks sound like, and that the game plays them in stereo.
- **Confirmed:** the drive runs at either speed, and CD audio reaches the speakers through a small program the game supplies. So a game is free to pick samples apart like this. Atari’s CD chapter says both.
- **Inferred:** the layout in the table. It was my first guess. Blue Lightning turned out to use a tighter one, shown below. So did Battlemorph.

**How to spot it:** in normal sound, each sample is close to the one before it. In a woven track it is closer to the one two steps back, or the steps come in uneven pairs. The program measures that at 24 places in the track, then splits it into two stereo songs. On a track I wove myself, both songs came back sample for sample.

### What two real discs showed

Blue Lightning does weave its music, only more tightly than I guessed. Battlemorph does exactly the same, so you remembered both games right. The CD version of Hover Strike doesn’t weave anything.

**Blue Lightning, second session, tracks 4 to 10.** The game reads these at double speed. Every 16 bytes are one moment in time, 22,050 times a second:

| Bytes | What they hold |
| --- | --- |
| 1 and 2 | A fixed mark, so the player can find its place |
| 3 and 4 | Song 1, left and right |
| 5 and 6 | Song 2, left and right |
| 7 and 8 | Two strings of sound effects |
| 9 and 10 | Song 3, left and right |
| 11 and 12 | Two more strings of sound effects |
| 13 to 16 | Empty |

- **Why you heard two songs at half speed:** a CD player hands bytes 3 and 4 to one ear, and 5, 6, 9 and 10 to the other. One ear gets song 1 with effects, the other gets songs 2 and 3. It reads at normal speed, so all of it crawls. Your ears were right.
- **Why bother:** the game can switch songs, or fire an effect, without moving the CD laser. The effects go round and round so that one is always about to pass by. **Inferred**
- **How the bytes become sound:** each one is multiplied by its own size, the same squaring idea as in Atari’s samples. **Confirmed** in the game’s own sound program.
- **How many songs:** five different ones. The slots often hold copies, and tracks 7 to 10 all repeat a song from track 4. **Confirmed**

I flew a mission in the emulator and got shot down, but the music player stayed idle there. So these five songs follow the game’s code, and haven’t been compared with the running game.

**Hover Strike (CD).** Its music is four ordinary stereo tracks in the first session. Three of them turned up in the running game at normal speed. The fourth never came up. The second session holds five videos and the levels with their effects, and no woven track. **Confirmed** for this copy.

**Battlemorph.** Tracks 4 to 9 are woven with the same layout as Blue Lightning: three stereo songs side by side, plus sound effects. Track 9 is a second copy of track 5, which leaves 15 different songs. The first session holds one ordinary track of 55 seconds. On a normal CD player, the first song lands in the left ear and the other two are mashed together in the right, all at half speed. **Confirmed** on the disc for the layout. The emulator never played the woven songs, so they couldn’t be compared with the running game.

**A trap in Hover Strike’s videos.** Atari’s disc tools wrap a video in a fake sound file header, so that a CD burner accepts it. All five have one. Play that “sound file” and you get noise. **Confirmed**

### Finding files without a file system

There’s no directory on the disc. Instead:

- Each track starts with a label reading `ATARI APPROVED DATA HEADER ATRI`.
- Each file is preceded by a 64 byte marker: one four-letter code repeated 16 times. The drive isn’t precise about where it starts reading, so the game reads early and waits for the marker to go by.

Those markers let the program cut a track back into the original files. **Confirmed** from Atari’s track building tool. Some developer discs lack them.

### Video files hold music too

Jaguar CD video uses a format called Cinepak film. It starts with the letters `FILM` and carries a table that says exactly which blocks are audio and at what rate. That means the soundtrack can be pulled out cleanly, with no guessing. **Confirmed** from the official format document

### Which disc images keep the second session

- **CUE/BIN:** yes, if the cue sheet has `REM SESSION 02` lines, as Redump ones do.
- **CDI:** yes.
- **CHD:** only if made with a very recent version of the converter, from August 2026 or later. Older ones flatten the two sessions.
- **ISO:** no. It loses the game data entirely.

## How the Jaguar stores its video

All four of your discs use **Cinepak**, a video format from the early 1990s that was also common on Macs, Windows PCs and the Sega Saturn. It was built for slow machines: packing a video takes ages, but unpacking it is almost only copying.

### Why it needs packing at all

The intro of Hover Strike is 320 x 240 pixels at 20 pictures a second. With 2 bytes per pixel, that would be about 3 MB every second. A double-speed Jaguar CD drive delivers about 350 KB a second. The video on the disc averages about 270 KB a second with its sound, so it has been squeezed to less than a tenth. **Confirmed** by measuring the disc.

### How a picture is put together

Think of it as mosaic work.

1. **Cut the picture in two:** most of the discs split every picture into a top and a bottom strip.
2. **Make a box of tiles for each strip:** up to 256 tiny tiles, each 2 x 2 pixels. A tile holds four brightness values but only one color, because eyes notice brightness far more than color.
3. **Lay the tiles:** the picture is a list of tile numbers, one 4 x 4 pixel square at a time. A detailed square gets four tiles. A plain one gets a single tile, stretched to fill it.
4. **Skip what didn’t change:** most pictures only list the squares that differ from the last picture, and only the tiles that were swapped.

Step 3 is where the blocky look of 1990s game video comes from. Every so often there’s a complete picture that needs nothing from the ones before it. **Confirmed:** the program’s own decoder follows these rules, and its pictures match those of an independent decoder.

### How picture and sound travel together

The disc can’t fetch two things at once, so the video is cut into pieces about a second long. Each piece holds its own small timetable, a block of sound and the pictures that go with it. The console plays the sound steadily and shows each picture when its time comes. A marker of 64 identical bytes in front of each piece lets the game find its place if the drive slips. **Confirmed** from Atari’s document and on both discs.

### The two discs side by side

|  | Hover Strike (CD) | Blue Lightning |
| --- | --- | --- |
| Videos | 5 | 25 |
| Picture | 320 x 240 | 320 x 288 |
| Pictures per second | 20 | 15 |
| Sound | 8-bit stereo, squared, about 22 kHz | 8-bit mono, about 22 kHz |
| Where | one per track, tracks 11 to 15 | all in track 3 |

Blue Lightning’s pictures have 288 lines, the height of a European TV picture. On an American Jaguar in the emulator, the top 16 and the bottom 32 lines or so fall off the screen. The saved videos show all of it.

### A small mystery: 22,050 or 22,254?

Blue Lightning’s videos never say how fast their sound should run. Atari’s document says to assume 22,050 samples a second, but then the sound of the intro ends half a second after the picture. At 22,254.5 it ends with the picture, to within a twentieth of a second, on all but one of the 25. That odd number is the sound speed of the early Macs, and Atari’s video tools ran on a Mac. Battlemorph then settled it: most of its videos do state their speed, and it works out to the same one. **Confirmed**, so the saved videos use it.

### The table that lies

Battlemorph has 14 videos, 320 x 288 at 15 pictures a second. In 11 of them, the timetable inside the film gives the wrong place for the sound. It names where each block of sound ends, not where it starts. Read it by the book and you play a slice of picture as if it were sound, which is a harsh hiss.

The clue was that those “sounds” opened with the same bytes as a picture. Stepping back by exactly one block gives smooth sound that matches the running game. The program now spots this by checking that each block follows the one before it. **Confirmed** for the title and the intro in the running game. The other three videos have a correct table, so Atari’s tools probably changed along the way. That last part is **inferred**.

Three of the 14 are the same scene with different sound, and so are two others.

### Vid Grid: a disc that is nearly all video

Vid Grid turns music videos into sliding puzzles. Its 12 videos, ten songs plus an intro and an outro, run for almost an hour and fill nearly the whole disc.

- **Stored whole:** the disc holds each video in one piece. The game cuts it into tiles and shuffles them while it plays. **Confirmed** by comparing the disc with the running game.
- **Small picture, film speed:** 240 x 180 at 24 pictures a second. The smaller picture leaves room for more pictures a second and for stereo sound.
- **One strip instead of two:** each picture is a single strip with one box of tiles.
- **No title music of its own:** the title screen plays a piece of Give It Away, straight from that video. **Confirmed**, the bytes in memory are the same as on the disc.
- **Names:** the game has a list of song titles, and next to it a list of track numbers. That’s where the file names come from.

### Checked against the running games

- **Seen in the emulator:** Hover Strike’s intro, videos 1, 2, 3, 5, 6 and 12 of Blue Lightning, the title and intro of Battlemorph, and two videos of Vid Grid. Pictures and layout match. Blue Lightning’s greys look a touch more neutral in the game than in the saved file.
- **Timing:** Hover Strike’s intro keeps picture and sound within a twentieth of a second of each other. In Blue Lightning’s intro, the emulator’s sound jumped ahead by about 0.7 seconds partway through, so there the check only covers the picture speed.
- **Not seen:** The other 45 of the 56 videos. They use the same format and decode without errors.
- **Cartridges:** none of the 56 games has a Cinepak video. A cartridge holds a few megabytes at most, which is only seconds of video like this. Animations in a game’s own private format aren’t covered by that search.

## When nothing is recognised

Some games will have players nobody has documented. For those, the honest route is to run the game’s own code in an emulator and record what it plays. You get exactly what the game would play, but as a recording, with any sound effects baked in.

## What your first eight cartridges showed

These were the first eight, and a closer look at how they work. All eight start in the emulator without a BIOS, and all eight keep their music as notes and samples, not as recordings.

| Game | How it stores music | Songs |
| --- | --- | --- |
| Atari Karts | ProTracker modules, in a packer of its own | 12 |
| Bubsy | ProTracker modules, in Rob Northen’s packer | 8 |
| Doom | Doom’s own format | 11 |
| I-War | ProTracker songs without samples, plus one shared bank, packed | 9 |
| Kasumi Ninja | Atari’s synth, FULSYN | 13 |
| Pinball Fantasies | Tracker music in a private row format, packed | 39 tunes and about 110 jingles |
| Tempest 2000 | ProTracker modules, sitting in the open | 7 |
| Ultra Vortek | Tracker music in a private layout, shared samples | 11 |

**Confirmed** for each format: at least one song per game was compared with what the running game plays, and it lined up at the right speed and pitch. Most other songs never came up in those runs, so they rest on the same player being right.

### Private packers

Atari Karts labels its packed files `MDC1`. Pinball Fantasies has no label, only a file name whose last letter has one bit flipped to mark its end. Neither is known to any unpacking library I found. I worked out the second one by reading the small program the game loads into its graphics chip to do the unpacking. **Confirmed**, because every packed song opens to exactly the length written in front of it.

### Tracker music in disguise

Ultra Vortek and Pinball Fantasies both keep the ProTracker idea, four voices and a grid of notes, and change the wrapping.

- **Ultra Vortek** splits each cell differently and keeps a separate list of which samples and which speed each song wants. The song names come from the game’s own menu, in the same order. The order is **inferred**.
- **Pinball Fantasies** stores empty cells as a single byte. One file per table holds the main tune and every jingle, each one ending in a jump back to its own start. The program follows those jumps to tell them apart.

### Speed traps

- **Ultra Vortek runs 3.9% fast.** The likely reason is that its player counts on 20,000 samples a second, while the closest speed the console can do is 20,774. So the whole soundtrack is a bit quicker and higher than its composer’s copy. **Confirmed** for the speed, measured against the running game. The reason is inferred.
- **Pinball Fantasies adds one step to every beat** on an American console, because the screen refreshes 60 times a second and not 50. The music keeps nearly the same speed. **Confirmed**

### Which speaker plays what

On the Amiga, voices 1 and 4 come out of one side and 2 and 3 out of the other. I-War and Tempest 2000 keep that. Atari Karts pairs 1 with 3. Pinball Fantasies pairs 1 with 2, and so does Ultra Vortek, on the opposite side. I measured this by playing each voice alone and seeing which side of the game’s sound it matched. **Confirmed**

### Kasumi Ninja bends the synth

Its songs only sound right after the game has edited the instruments while loading them, for example doubling some volumes. The program now makes the same edits. **Confirmed**, 98 to 99% alike on three pieces.

### What the BIOS files hold

The standard BIOS and both Stubulators carry a short FULSYN score of about two seconds. The program finds the notes, but not the instruments, so it can only save it as a score and a MIDI file. The CD unit’s BIOS holds the synth’s code. No game needed any of them.

## Every cartridge you sent

Music comes out of 55 of the 56 games: 491 songs, plus 107 pinball jingles. Air Cars is the exception, because it only has sound effects.

- **Found in:** “cart” means the song sits in the cartridge. “Running” means it only turns up in memory while the game plays.
- **Best match:** how closely the best-matching song follows the running game’s own sound. Effects and engine noise pull it down, so 100% is out of reach. Around 50% can be luck.
- Most songs never came up in those short test runs. They rest on the same player being right.

| Game | How it stores music | Songs | Found in | Best match | Missing or unsure |
| --- | --- | --- | --- | --- | --- |
| Air Cars | No music, effects only | 0 |  |  |  |
| Alien vs Predator | Atari’s synth | 2 | cart | 95% | Song 1 only reached 55% |
| Atari Karts | ProTracker, own packer | 12 | cart | 86% |  |
| Attack of the Mutant Penguins | “v0.8” sound driver | 1 | running | 96% |  |
| Battle Sphere Gold | FastTracker (XM), wrapping removed | 19 | cart | 89% |  |
| Brutal Sports Football | Phrase lists of its own | 14 | cart | 96% |  |
| Bubsy | ProTracker, packed | 8 | cart | 94% |  |
| Cannon Fodder | Arch Rivals tracker | 6 | cart | 93% |  |
| Checkered Flag | Atari’s synth | 2 | running | 73% | Song 2 only reached 46%, so its instruments are suspect |
| Club Drive | Atari’s synth | 7 | cart | 48% | Engine noise covers the music, so not proven |
| Cybermorph | “v0.8” sound driver | 3 | cart | 87% | Rev 1 and Rev 2 hold the same music |
| Defender 2000 | ProTracker | 7 | cart | 92% |  |
| Doom | Doom’s own format | 11 | cart | 95% |  |
| Double Dragon V | Atari’s synth | 13 | cart | 81% | Some instrument sets are a good guess |
| Dragon: The Bruce Lee Story | Arch Rivals tracker | 16 | cart | 96% |  |
| Evolution: Dino Dudes | ProTracker | 11 | cart | 76% |  |
| Fever Pitch Soccer | Atari-style score played with samples | 4 | cart | 96% |  |
| Fight for Life | Atari’s synth | 2 | running | 85% | The Alt 1 copy holds the same music |
| Flashback | Atari’s synth | 13 | running | 91% | The game plays in mono, the saved songs keep their stereo |
| Flip Out! | Atari’s synth | 11 | running | 85% |  |
| Hover Strike | Atari’s synth | 7 | cart | 84% |  |
| Hyper Force | ProTracker | 2 | running |  | Silent in the emulator, so nothing to compare. More songs are likely |
| I-War | ProTracker, shared samples | 9 | cart | 93% |  |
| Iron Soldier | Atari’s synth | 1 | running | 83% |  |
| Iron Soldier 2 | Atari’s later synth | 1 | running | 79% |  |
| Kasumi Ninja | Atari’s synth | 13 | cart | 95% |  |
| Missile Command 3D | Atari’s synth | 7 | running | 89% |  |
| NBA Jam TE | Song lists with squeezed samples | 15 | cart | 83% |  |
| Pinball Fantasies | ProTracker in a private layout | 39 + 107 jingles | cart | 98% |  |
| Pitfall | ProTracker, each sample packed alone | 20 | cart | 99% |  |
| Power Drive Rally | Atari’s synth | 6 | running | 82% | Later levels may load more songs |
| Protector SE | Track lists of its own | 6 | cart | 90% |  |
| Raiden | ProTracker | 15 | cart | 69% |  |
| Rayman | Atari’s synth | 32 | cart | 79% | Some instrument sets are a good guess |
| Ruiner Pinball | Atari’s synth | 4 | running | 98% |  |
| Sensible Soccer | Atari’s synth | 2 | cart | 90% |  |
| Skyhammer | Atari’s later synth | 2 | cart | 89% |  |
| Soccer Kid | ProTracker | 15 | cart | 91% |  |
| Space War 2000 | Atari’s synth | 2 | cart | 78% |  |
| Super Burnout | Its own tracker, 10 or 16 voices | 14 | cart | 91% |  |
| SuperCross 3D | Atari’s synth | 8 | cart | 71% | Two songs miss one of their instruments, and one lasts a second |
| Syndicate | MIDI with sampled instruments | 6 | cart | 91% |  |
| Tempest 2000 | ProTracker | 7 | cart | 88% |  |
| Theme Park | MIDI with sampled instruments | 16 | cart | 72% |  |
| Total Carnage | Atari’s synth | 5 | cart | 84% |  |
| Towers II | ProTracker | 1 | running | 74% |  |
| Trevor McFur | Atari’s synth | 3 | cart | 59% | Two songs miss one instrument |
| Troy Aikman NFL Football | Atari’s synth | 5 | cart, running | 82% |  |
| Ultra Vortek | ProTracker in a private layout | 11 | cart | 80% | The v0.94 beta holds the same music |
| Val d’Isère | Sequencer of its own | 11 | cart | 89% |  |
| White Men Can’t Jump | Same as NBA Jam | 5 | cart | 68% |  |
| Wolfenstein 3D | MIDI with sampled instruments | 15 | cart | 74% |  |
| Worms | Arch Rivals tracker | 7 | cart | 87% |  |
| Zero 5 | Packed tracker module | 4 | cart |  | Silent in the emulator. The song data matches the game’s memory |
| Zool 2 | ProTracker | 7 | cart | 91% |  |
| Zoop! | Atari’s synth | 6 | cart | 76% |  |

### What the whole pile teaches

- **Atari’s synth wins on numbers.** 21 games use it and 2 more use a later version. Plain ProTracker comes next with 12. **Confirmed**
- **Players run in families.** Cannon Fodder, Dragon and Worms share a tracker. NBA Jam and White Men Can’t Jump share another. Syndicate and Theme Park, both Bullfrog games, share a third. **Confirmed**
- **A score is only half a synth song.** The notes are easy to spot, but the instruments often sit somewhere else, or get picked by the game as the level loads. Zoop has a private shopping list per song. For such games the program looks inside the sound chip while the song plays and reads which instruments are really there. **Confirmed**
- **Which speaker gets what differs per game.** Towers II swaps the usual ProTracker sides. I had the Arch Rivals and NBA Jam players the wrong way round at first, and only the running game showed it. **Confirmed**
- **A console with stereo doesn’t mean a game with stereo.** Fever Pitch, Syndicate, Theme Park, Total Carnage and Val d’Isère all play in mono, or close to it. **Confirmed**

## What the program has proved so far

This table covers the home-made cartridges and discs and the free homebrew. The commercial games and CDs have their own sections above.

| Tested | How | Result |
| --- | --- | --- |
| Atari’s synth | Its real code ran in the emulator with a tune of mine, next to my own player | 11 of 12 voice types match, and three test tunes came out 89 to 99% alike, section by section |
| Light Speed Player | A homebrew demo recorded in the emulator, next to my own player | 96% alike |
| Trackers | Tagged, untagged, shared samples, unsigned and squared samples, packed | All found, and the saved files match the originals |
| Discs | One two-session disc in five image formats | Same finds in all five, CD audio exact to the byte |
| Not music | Noise, pictures, program code, number tables | Nothing reported as music |

Three lessons from the testing:

- **Pictures can pass for sound.** A smooth picture is as gentle as a melody, numerically. What gives it away is that it repeats at one fixed distance, the width of a row.
- **Pictures can pass for songs, too.** A flat picture in the CD BIOS fooled the program into finding a six second “song”. Every number in it was legal. What gave it away: all the instrument names were made of invisible characters, and nearly every sample had the same length.
- **Running the game works.** One homebrew demo shows nothing at all when you scan the ROM, because its music is packed. Started in the emulator, it unpacks the song itself, and the program finds it in memory and saves the real thing, not only a recording.

## Dead ends so far

- **The official synth manual** in the developer kit is a scan with no readable text, so I worked from the synth’s source code instead.
- **“It’s just Red Book at another speed”** doesn’t explain most of session 2, which is game data. But I dropped it too quickly: for Blue Lightning it is close to the truth.

* **The synth’s wavetable voice:** the one kind out of twelve that my player leaves out. The program says so when a song uses it.
* **Published notes on Blue Lightning or Battlemorph music:** two searches turned up song collections, and nothing on how the discs store them.

## Still open

- How the other CD games store their music. Two are done, and both do it differently. The cartridges are done, apart from songs that only load in later levels.
- Whether some CD games store music in session 2 as plain sound with no label and no video. The program needs a way to guess at those, and to say it is guessing.

### Games that would answer the most

From your own copies:

1. **Any other Jaguar CD:** shows whether more games weave their songs, and in which layout.

## Sources

- [Atari Jaguar developer kit, collected by cubanismo](https://github.com/cubanismo/jaguar-sdk): synth source, track tool manual, Cinepak document. The Atari material is still under Atari’s copyright, so none of it goes into the program.
- [Virtual Jaguar, libretro version](https://github.com/libretro/virtualjaguar-libretro): emulator source and its notes on discs. Free software under the GPL version 3.
- [Jaguar Doom source](https://github.com/jaguar64/samples/tree/master/JagDoom): id Software’s code, read only for how the format works.
- [mega\_JAG by ericde45](https://github.com/ericde45/mega_JAG): homebrew that uses LSP, under the GPL version 3.
- [Imagitec player discussion](https://forums.atariage.com/topic/157184-imagitec-designs-mod-player-informations) on AtariAge.
- [Jaguar CD track format discussion](https://forums.atariage.com/topic/35612-need-feedback-from-experts-on-jagcd-sessiontrack-format/) on AtariAge.
- [Sound on the Jaguar](https://www.yaronet.com/topics/188889-faire-du-son-sur-jaguar), in French, on yAronet.
