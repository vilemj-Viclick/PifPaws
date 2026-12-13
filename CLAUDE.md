# PifPaws - instructions for Claude

Browser arena shooter with four cute animals, peer-to-peer over WebRTC. Read README.md first for the overview.

## Hard rules
- **Original IP only.** The gameplay is inspired by Bulánci, but never copy or reference its name, characters, art, sounds or level
  designs. All art is procedural canvas drawing (`client/src/game/draw.ts`); do not add assets taken from elsewhere.
- Stack: React + TypeScript (strict) on the client; Node.js signaling server written in TypeScript that is **compiled to plain JS** and
  runs with just `node` (no tsx/ts-node in production).
- The animals and their distinct colours are fixed: slot 0 frog (green), 1 cat (violet), 2 squirrel (red-orange), 3 hedgehog (grey-brown).
  Keep the colours clearly distinguishable.

## Architecture (keep these properties)
- **No host.** Any player, including the first one to join, may leave at any time and the others must keep playing. Don't introduce
  state that only one peer owns. Each player is authoritative for their own animal/ammo/frags; bullets are events simulated locally on
  every client; the victim's client reports hits (`h`).
- The server only does roster + slot assignment + signaling relay. Never route game traffic through it.
- Unplayed animals are **bots** (teleport, turn in place, shoot, can be shot, never land on/next to a player). The *leader*
  (connected client with the lowest peer id) simulates them (`game/ai.ts` + `Game.updateBot`) and streams `n` messages; leadership
  migrates automatically when the leader leaves. Animals are solid (`Game.separate`).
- Movement: pressing a direction first turns the animal in place; it walks only when already facing that way or after
  `TURN_LOCK_MS` of holding. The blaster sits off-centre, held in the left hand (`GUN_OFFSET`, `GUN_SIDE`), bullets fly along that offset line.
- Wire types live in `shared/protocol.ts` (types/constants only, imported by both sides). Change them in one place.
- Data channels are pre-negotiated: id 0 `events` (reliable), id 1 `state` (unreliable, 20 Hz).
- Validate every incoming network message (slot ownership, finite numbers, bullet speed) - see `Game.handleMessage`.

## Layout
- `client/src/game/` constants, engine (simulation + render loop), draw (animals), ai (bot aiming/teleport spots)
- `client/src/net/mesh.ts` signaling WebSocket + RTCPeerConnection mesh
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
  (Playwright) against `npm start`; use `--disable-features=WebRtcHideLocalIpsWithMdns` for local WebRTC in headless runs.

## Ideas not done yet
Weapon pickups, obstacles/maps, bot opponents, TURN server config, mobile touch controls, sound.
