# PifPaws - instructions for Claude

Browser arena shooter with four cute animals, peer-to-peer over WebRTC. Read README.md first for the overview.

## Hard rules
- **Original IP only.** The gameplay is inspired by Bulánci, but never copy or reference its name, characters, art, sounds or level
  designs. All art is procedural canvas drawing (`client/src/game/draw.ts`); do not add assets taken from elsewhere (sound files: see Sound).
- Stack: React + TypeScript (strict) on the client; Node.js signaling server written in TypeScript that is **compiled to plain JS** and
  runs with just `node` (no tsx/ts-node in production).
- The animals and their distinct colours are fixed: slot 0 frog (green), 1 cat (violet), 2 squirrel (red-orange), 3 hedgehog (grey-brown).
  Keep the colours clearly distinguishable.

## Architecture (keep these properties)
- **No fixed host.** Any player may leave at any time and the others keep playing. The server only does roster + slot
  assignment + signaling + a clock echo (`ping`/`pong`) + ICE server config. It never runs game logic. Game traffic goes
  peer-to-peer; only for a peer pair with no open data channel (strict/carrier NAT, or still connecting) `Mesh` sends the same
  messages through the server as dumb `relay` forwarding (`mesh.ts`, the HUD shows direct/relayed per player). Keep it dumb.
- **Shared clock.** All timestamps in game messages are server time (`net/clock.ts`, NTP-style offset from the signaling socket).
- **Time-based simulation, never frame-based.** `Game.advance()` replays the clock in fixed steps (`STEP_MS`) from a `setInterval` and
  from every incoming message, so a hidden/throttled tab catches up; `requestAnimationFrame` only draws. Bullets are not integrated:
  position = origin + velocity * (now - shot time) (`game/judge.ts`). Do not add per-frame `dt` physics.
- **Hit authority.** Players (animal handlers) elect one authority: lowest average RTT to the other players (`game/authority.ts`;
  pings `p`/`q`, reports `l`, claims `a`). Elected only when there is none or it left (it repeats its claim so newcomers learn it);
  with no player there is no authority and bots are passive. Only the authority judges hits (`Judge.evaluate`, up to
  `now - AUTHORITY_HOLDBACK_MS`) and sends death verdicts `d {id, victim, killer, x, y, ts}`; late position samples are cross-checked
  against bullets (`Judge.addSample(..., recheck)`). Victims snap to the verdict position. Every client records all samples/bullets so
  any of them can take over instantly. The authority does not stream bullets; everyone simulates them from `b {ts, origin, velocity}`.
- Each player is authoritative for their own position, ammo and frags (`s` messages with timestamp and remaining spawn protection).
- The authority also simulates the bots (`game/ai.ts` + `Game.updateBot`) and streams them as `n`. Bots teleport, turn in place, shoot,
  can be shot, never land on/next to a player. Animals are solid (`Game.separate`).
- Movement: pressing a direction first turns the animal in place; it walks only when already facing that way or after
  `TURN_LOCK_MS` of holding. The blaster sits off-centre, held in the left hand (`GUN_OFFSET`, `GUN_SIDE`), bullets fly along that offset line.
- Wire types live in `shared/protocol.ts` (types/constants only, imported by both sides). Change them in one place.
- Data channels are pre-negotiated: id 0 `events` (reliable), id 1 `state` (unreliable, 20 Hz). ICE servers (STUN, optional TURN via
  `TURN_URLS` + `TURN_SECRET` or `TURN_USERNAME`/`TURN_CREDENTIAL`) come from the server's `hello` message.
- Validate every incoming network message (slot ownership, only the authority may send `d`/`n`/bot `b`, finite numbers, bullet speed) -
  see `Game.handleMessage`.

## Sound
- `client/src/game/audio.ts` (`Sfx`). Recorded/generated files in `client/public/sounds/` (listed in `manifest.json`) are used when present; every kind without files falls back to the WebAudio-synthesised sounds, so the game always works. Only add files that are our own generations or CC0 and record each in `client/public/sounds/CREDITS.md` (never copy sounds from Bulánci or other games). Variants rotate round-robin per kind. The AudioContext is created on the first user gesture. The engine plays sounds only for fresh events in a visible tab (`Game.fresh`), so a catching-up tab stays silent. Levels live in `tweaks.ts` (`SOUND_*`).

## Layout
- `client/src/game/` constants/tweaks, engine (simulation, network handling, render), judge (bullets + hit authority), authority (election), draw (animals), ai (bot aiming/teleport spots)
- `client/src/net/mesh.ts` signaling WebSocket + RTCPeerConnection mesh + relay fallback; `client/src/net/clock.ts` shared clock
- `client/src/components/Hud.tsx` status tiles (own tile first and bigger)
- `server/src/index.ts` signaling + static hosting; compiled to `server/dist/server/src/index.js`

## Commands
- `npm install`; `npm run dev` (server on :8080 + Vite on :5173); `npm run build`; `npm start`
- `npm run typecheck` and `npm test` must pass before committing.

## Conventions
- TypeScript strict, no `any`. Server code uses ESM with `.js` import suffixes (NodeNext).
- Tunable gameplay numbers (speeds, clip, reload, invulnerability, bot timing, ...) go in `client/src/game/tweaks.ts` (documented,
  meant to be edited by the owner); fixed geometry/looks stay in `constants.ts`.
- Keep dependencies minimal; prefer the platform (canvas, WebRTC) over libraries.
- Test pure logic with vitest (`*.test.ts` next to the code). Multiplayer was verified by opening several Chromium pages
  (Playwright) against `npm start` (open the page with `?debug` to get `window.__game.debugInfo()`; CDP `Page.setWebLifecycleState` frozen/active simulates a suspended tab); use `--disable-features=WebRtcHideLocalIpsWithMdns` for local WebRTC in headless runs. To simulate a peer that cannot connect directly, wrap `RTCPeerConnection` in an init script with `iceTransportPolicy: 'relay'` and no ICE servers. When testing multiplayer also check that
  every client keeps agreeing on who is alive after deaths/respawns, and run one client with a skewed clock (override `performance.timeOrigin`).

## Ideas not done yet
Weapon pickups, obstacles/maps, mobile touch controls, music.
