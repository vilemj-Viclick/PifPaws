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

export type SignalData =
  | { kind: 'offer' | 'answer'; sdp: string }
  | { kind: 'ice'; candidate: IceCandidate };

// ---- client <-> signaling server (WebSocket) ----

export type ClientMsg =
  | { t: 'join' }
  | { t: 'leave' }
  | { t: 'signal'; to: number; data: SignalData };

export type ServerMsg =
  | { t: 'hello'; id: number; peers: PeerInfo[] }
  | { t: 'peer-update'; peer: PeerInfo }
  | { t: 'peer-left'; id: number }
  | { t: 'join-denied' }
  | { t: 'signal'; from: number; data: SignalData };

// ---- peer <-> peer (WebRTC data channels) ----

export type GameMsg =
  /** State of the sender's own animal, ~20 Hz, unreliable channel. */
  | {
      t: 's';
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
      iv?: number;
      /** frags scored by this player */
      fr: number;
    }
  /**
   * State of all bot animals (slots nobody controls), sent by the "leader"
   * (the connected client with the lowest id) so bots behave identically for everyone.
   */
  | { t: 'n'; a: { slot: number; x: number; y: number; f: number; a: number; r: number; al: 0 | 1; iv?: number }[] }
  /** A bullet was fired. Every client simulates it locally. */
  | { t: 'b'; id: string; slot: number; x: number; y: number; vx: number; vy: number }
  /** The victim's client reports a hit on its own animal. */
  | { t: 'h'; id: string; victim: number; killer: number };
