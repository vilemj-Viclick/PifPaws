/**
 * Wire protocol shared by the signaling server and the browser client.
 * Types and constants only - keep this file free of runtime dependencies
 * (it is compiled by both the server's tsc and the client's Vite build).
 */

export const MAX_PLAYERS = 4;
/** Hard cap on simultaneously connected clients (players + spectators). */
export const MAX_PEERS = 24;

export type Species = 'frog' | 'cat' | 'squirrel' | 'hedgehog';
/** Slot index -> animal. Slot 0..3 are the four playable animals. */
export const SPECIES: readonly Species[] = ['frog', 'cat', 'squirrel', 'hedgehog'];

export interface PeerInfo {
  id: number;
  /** null = spectator, 0..3 = controls that animal */
  slot: number | null;
}

export interface IceCandidate {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** Same shape as the browser's RTCIceServer (this file is also compiled without the DOM lib). */
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type SignalData =
  | { kind: 'offer' | 'answer'; sdp: string }
  | { kind: 'ice'; candidate: IceCandidate };

// ---- client <-> signaling server (WebSocket) ----

export type ClientMsg =
  | { t: 'join' }
  | { t: 'leave' }
  | { t: 'signal'; to: number; data: SignalData }
  /** clock sync: the server answers with its own time */
  | { t: 'ping'; c: number }
  /**
   * Fallback when no direct WebRTC connection to a peer could be made (strict/carrier NATs):
   * the server just forwards `data` (a JSON-encoded GameMsg) to the listed peers.
   */
  | { t: 'relay'; to: number[]; data: string };

export type ServerMsg =
  | { t: 'hello'; id: number; peers: PeerInfo[]; ice?: IceServer[] }
  | { t: 'peer-update'; peer: PeerInfo }
  | { t: 'peer-left'; id: number }
  | { t: 'join-denied' }
  | { t: 'signal'; from: number; data: SignalData }
  /** `c` echoed from the ping, `s` = server Date.now() */
  | { t: 'pong'; c: number; s: number }
  | { t: 'relay'; from: number; data: string };

// ---- peer <-> peer (WebRTC data channels) ----
//
// Every `ts` is on the shared clock (server time in ms, see client/src/net/clock.ts) so that
// physics can be replayed exactly no matter when a message arrives.

export interface BotState {
  slot: number;
  x: number;
  y: number;
  f: number;
  a: number;
  r: number;
  al: 0 | 1;
}

export type GameMsg =
  /** Position/ammo of the sender's own animal, ~20 Hz, unreliable channel. */
  | {
      t: 's';
      ts: number;
      slot: number;
      x: number;
      y: number;
      /** facing angle, radians */
      f: number;
      /** bullets left in clip */
      a: number;
      /** reload progress 0..1, or -1 when not reloading */
      r: number;
      /** alive flag */
      al: 0 | 1;
      /** remaining spawn protection in ms (0 = none) */
      iv: number;
      /** frags scored by this player */
      fr: number;
    }
  /** Bot animals' state, sent only by the authority (~20 Hz, unreliable). */
  | { t: 'n'; ts: number; a: BotState[] }
  /**
   * A bullet was fired at time `ts` from (x, y) with velocity (vx, vy). Its whole flight is determined
   * by these initial conditions, so everybody (and the authority) simulates it locally.
   */
  | { t: 'b'; ts: number; id: string; slot: number; x: number; y: number; vx: number; vy: number }
  /**
   * Death verdict, only from the authority. `(x, y)` is where the victim was at time `ts`
   * (a lagging victim snaps there). Removes bullet `id`.
   */
  | { t: 'd'; ts: number; id: string; victim: number; killer: number; x: number; y: number }
  /** latency probe / answer (unreliable) */
  | { t: 'p'; c: number }
  | { t: 'q'; c: number }
  /** a player's average round trip (ms) to the other players, -1 = unknown. Input to the election. */
  | { t: 'l'; avg: number }
  /** "I am the authority" claim for election round `epoch` */
  | { t: 'a'; epoch: number };
