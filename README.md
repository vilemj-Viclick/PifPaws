# PifPaws

A tiny browser arena shooter starring four cute animals - a **frog**, a **cat**, a **squirrel** and a **hedgehog**.
Open the page, watch the arena, click **Join** and start shooting. Up to four people play at once; everyone else spectates.

Inspired by the *gameplay feel* of classic top-down-ish arena shooters, but PifPaws is its own game: original name, characters and
art (all drawn in code, no image assets).

## How it works

- **Frontend**: React + TypeScript + Vite, rendering on a `<canvas>`.
- **Server**: a very small Node.js signaling server (TypeScript compiled to plain JS, uses `ws`). It hands out player slots and relays
  WebRTC offers/answers/ICE. It also serves the built client in production.
- **Multiplayer**: full-mesh WebRTC data channels with a shared (server-synchronised) clock. Each player owns their own animal.
  The server stays tiny. Among the players, one browser, the **authority** (the player with the lowest average latency to the others),
  decides who got hit; it is elected only when there is none (e.g. the previous one left). Bullets are not streamed: a shot is sent once
  with its origin, velocity and timestamp, and everybody (including the authority) computes its flight from time alone. The authority
  replays bullets against the players' timestamped positions, so a laggy player who "dodged" too late is still hit, and it snaps to where
  it really was when it died. The simulation is time based, so a hidden browser tab keeps playing and catches up when shown again.
- Animals nobody controls are **bots** (they only act while at least one player is present; the authority simulates them): they teleport (animated) at their own irregular pace to spots where they can shoot or stay out of the line of fire, turn in place and shoot, and can be shot. They hand over automatically when the authority leaves.

## Controls

| Key | Action |
| --- | --- |
| Arrow keys | Tap to turn on the spot, hold to walk |
| Esc | Leave the arena (back to spectating) |
| M | Mute / unmute sound (volume slider in the header) |
| Space | Shoot, one bullet per press (6-shot clip, then a reload) |

Your own status tile is always first (bottom-left) and larger. It shows frags and clip ammo, or the reload animation.

## Sound

Sound kinds: silenced-blaster "pew" shots, teleports, deaths (wet splat plus a groan), spawns (woop, pop, ...), a dry click when you shoot with an empty clip and a magazine click-clack when your reload finishes (the last two only for your own animal). Each kind rotates through its variations with slight random pitch and stereo panning by arena position.

The game plays CC0 sound files from `client/public/sounds/` (Kenney packs plus our own synthesised groans, see `CREDITS.md` there). Replace or add files by listing them in `manifest.json` (ready-made AI generation prompts and the format are in that folder's README). A kind without files falls back to a sound synthesised with WebAudio (`client/src/game/audio.ts`). Audio starts after the first click or key press (browser rule). Volume and mute are remembered; the mix is in `tweaks.ts`.

## Tweaking the game

All gameplay knobs (move speed, turn delay, clip size, reload time, bullet speed, respawn and spawn-protection time, bot timing,
whether bots may shoot diagonally, ...) live in [`client/src/game/tweaks.ts`](client/src/game/tweaks.ts), each with a comment.

## Running

Requires Node.js 20+.

```bash
npm install

# development: server (auto rebuild + restart) on :8080, Vite on :5173
npm run dev          # open http://localhost:5173

# production-style: one process serves the client and the signaling
npm run build
npm start            # open http://localhost:8080  (PORT env var to change)
```

Other scripts: `npm run typecheck`, `npm test`. CI (`.github/workflows/ci.yml`) runs install, typecheck, tests, build and a smoke test of the compiled server on every PR.

Open the page in two or more browser tabs to try multiplayer locally.

## Deploying to TrueNAS

`npm run deploy` builds a Docker image (Docker Desktop must be running), pushes it to `ghcr.io/vilemj-viclick/pifpaws`
and TrueNAS SCALE (24.10 or newer) runs it as a custom app.

One-time setup:

1. Log Docker in to GitHub's registry with a token that has the `write:packages` scope. With the GitHub CLI:
   ```bash
   gh auth refresh -h github.com -s write:packages
   gh auth token | docker login ghcr.io -u vilemj-viclick --password-stdin
   ```
2. Run `npm run deploy` once, then make the `pifpaws` package public on GitHub (profile > Packages > pifpaws >
   Package settings > Change visibility), so TrueNAS can pull it without credentials.
3. In TrueNAS: Apps > Discover Apps > menu > Install via YAML, name it `pifpaws`, paste
   [`deploy/truenas.yaml`](deploy/truenas.yaml). The game is then at `http://<nas-address>:31370`.

### Updates

Every push to `master` makes GitHub Actions publish a new image, tagged with a version (`0.1.<CI run number>`) and
`latest`. The app in TrueNAS uses `latest`, so TrueNAS shows **Update available** once it has seen the new image. It
checks about once a day; click Update to install it. To roll back, edit the app and replace `latest` with an older version.

If the publish step is denied access to a package that was first pushed from your computer, open the package on GitHub,
go to Package settings > Manage Actions access, and give the `PifPaws` repository the Write role.

To deploy your local files without going through GitHub, run `npm run deploy` (it also moves `latest`), then update the
app in TrueNAS. To have the script do that too, copy `.env.example` to `.env` and set `DEPLOY_SSH` (needs SSH enabled on
the NAS; `sudo` asks for your password).

## Networking notes

- Players try to connect directly (WebRTC). That fails behind strict or carrier-grade NATs, which is typical for phone
  hotspots. For such a pair the game automatically **falls back to relaying that traffic through the server**
  (the server only forwards messages; the game logic and the hit authority stay in the browsers). The HUD shows `direct`,
  `connecting` or `relayed` next to every other player, and `server` on the player whose browser is currently the authority. Relaying works everywhere but adds latency.
- ICE servers are configured on the server with environment variables (the clients get them on connect):
  `STUN_URLS` (default `stun:stun.l.google.com:19302`), and an optional TURN server, which keeps the traffic peer-to-peer even
  for strict NATs: `TURN_URLS` (e.g. `turn:turn.example.com:3478`) plus either `TURN_SECRET` (coturn `use-auth-secret` /
  `static-auth-secret`; short-lived credentials are generated per client) or `TURN_USERNAME` and `TURN_CREDENTIAL`.
- Serve over HTTPS in production (the client automatically uses `wss://`).
- Cheating is not a goal of this version: clients are trusted.

## Project layout

```
client/   React + Vite frontend (src/game: simulation, drawing; src/net: WebRTC mesh; src/components: HUD)
server/   Node signaling server (src/index.ts) -> compiled to server/dist
shared/   Wire-protocol types used by both sides
```

## License

MIT
