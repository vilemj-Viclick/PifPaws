# Sound files

The game plays the files listed in `manifest.json` (file names relative to this folder). Any kind with an empty list
uses the built-in synthesised sounds, so you can replace the sounds one kind at a time. Formats: ogg, mp3 or wav.
Several files per kind are rotated through in order; pitch is varied by +-6 % on each play.

```json
{ "shot": ["shot-1.ogg", "shot-2.ogg", "shot-3.ogg"], "death": ["death-1.ogg"] }
```

Kinds: `shot` (silenced blaster, each time any animal fires), `teleport`, `death`, `spawn`, `empty` (own trigger click
on an empty clip), `reload` (own magazine click-clack when the reload finishes).

Keep files short (under ~1 s, 0.5 s for shots) and trimmed with no leading silence. Volumes are in `client/src/game/tweaks.ts`.

## Generating them with AI (e.g. ElevenLabs "Sound Effects")

Prompts that fit the game; generate 3-5 variations of each and download as mp3/wav:

- shot: "silenced sci-fi blaster pistol shot, short, soft 'pew' with a muffled thump, video game, no echo"
- death: "wet cartoon splat with a short painful animal groan, squelchy, video game death sound, no music"
- teleport: "short magical sci-fi teleport whoosh with a little blip at the end, video game"
- spawn: "cute bouncy 'woop' pop sound, video game respawn, short"
- empty: "dry gun trigger click on an empty chamber, very short"
- reload: "pistol magazine inserted into a gun, click-clack, short"

The files that ship are CC0 (see `CREDITS.md`). Only add files you have the right to use (your own generations, or CC0). Record the source and license of every file in
`CREDITS.md` next to this file.
