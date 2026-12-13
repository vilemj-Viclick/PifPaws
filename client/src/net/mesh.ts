import { Clock } from './clock';
import type { ClientMsg, GameMsg, IceCandidate, PeerInfo, ServerMsg, SignalData } from '../../../shared/protocol';

export type MeshStatus = 'connecting' | 'online' | 'closed';

export interface MeshHandlers {
  onRoster(selfId: number, peers: PeerInfo[]): void;
  onGameMsg(from: number, msg: GameMsg): void;
  onStatus(status: MeshStatus): void;
  onJoinDenied(): void;
}

interface Link {
  pc: RTCPeerConnection;
  /** reliable + ordered: shots, hits */
  events: RTCDataChannel;
  /** unreliable + unordered: position updates */
  state: RTCDataChannel;
  pendingIce: IceCandidate[];
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

/**
 * Full-mesh WebRTC. The WebSocket to the server is used only for the roster
 * and for relaying SDP/ICE; once two peers are linked, their data channels
 * live on independently of the server and of every other peer. Nobody is
 * "the host", so the first player leaving cannot take the game down.
 *
 * A pair of peers is linked when at least one of them is a player
 * (spectator <-> spectator links would carry nothing). The peer with the
 * smaller id makes the offer, which avoids offer collisions.
 */
export class Mesh {
  private ws: WebSocket | null = null;
  private selfId = 0;
  private peers = new Map<number, PeerInfo>();
  private links = new Map<number, Link>();
  private retryTimers = new Set<number>();
  private pingTimer = 0;
  readonly clock = new Clock();

  constructor(private h: MeshHandlers) {}

  connect(): void {
    this.h.onStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onmessage = (e) => this.onServerMsg(JSON.parse(String(e.data)) as ServerMsg);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      // Without the signaling socket the server no longer lists us, so the
      // other peers drop us as well. Tear down; the UI offers a reload.
      this.closeAllLinks();
      this.h.onStatus('closed');
    };
  }

  /** A burst of pings right away (best round trip wins), then a slow refresh. */
  private startClockSync(): void {
    const ping = () => this.sendServer({ t: 'ping', c: this.clock.stamp() });
    for (let i = 0; i < 6; i++) setTimeout(ping, i * 150);
    clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(ping, 15_000);
  }

  close(): void {
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.closeAllLinks();
  }

  join(): void {
    this.sendServer({ t: 'join' });
  }

  leave(): void {
    this.sendServer({ t: 'leave' });
  }

  /** Send to a single peer. */
  send(peerId: number, msg: GameMsg, reliable: boolean): void {
    const link = this.links.get(peerId);
    const ch = reliable ? link?.events : link?.state;
    if (ch?.readyState === 'open') ch.send(JSON.stringify(msg));
  }

  /** Send to every connected peer. */
  broadcast(msg: GameMsg, reliable: boolean): void {
    const data = JSON.stringify(msg);
    for (const link of this.links.values()) {
      const ch = reliable ? link.events : link.state;
      if (ch.readyState === 'open') ch.send(data);
    }
  }

  // ---- signaling ----

  private sendServer(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private signal(to: number, data: SignalData): void {
    this.sendServer({ t: 'signal', to, data });
  }

  private onServerMsg(msg: ServerMsg): void {
    switch (msg.t) {
      case 'pong': {
        const first = !this.clock.synced;
        this.clock.onPong(msg.c, msg.s);
        // "online" (Join enabled) only once the shared clock is known: every timestamp depends on it
        if (first && this.clock.synced) this.h.onStatus('online');
        break;
      }
      case 'hello':
        this.selfId = msg.id;
        this.peers = new Map(msg.peers.map((p) => [p.id, p]));
        this.rosterChanged();
        this.startClockSync();
        break;
      case 'peer-update':
        this.peers.set(msg.peer.id, msg.peer);
        this.rosterChanged();
        break;
      case 'peer-left':
        this.peers.delete(msg.id);
        this.dropLink(msg.id);
        this.rosterChanged();
        break;
      case 'join-denied':
        this.h.onJoinDenied();
        break;
      case 'signal':
        void this.onSignal(msg.from, msg.data);
        break;
    }
  }

  private rosterChanged(): void {
    this.h.onRoster(this.selfId, [...this.peers.values()]);
    this.ensureLinks();
  }

  private wantLink(peerId: number): boolean {
    const me = this.peers.get(this.selfId);
    const other = this.peers.get(peerId);
    return !!me && !!other && (me.slot !== null || other.slot !== null);
  }

  private ensureLinks(): void {
    for (const id of this.peers.keys()) {
      if (id !== this.selfId && !this.links.has(id) && this.wantLink(id)) this.createLink(id);
    }
  }

  // ---- WebRTC ----

  private createLink(peerId: number): Link {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    // Pre-negotiated channels: both sides create them with the same ids.
    const events = pc.createDataChannel('events', { negotiated: true, id: 0 });
    const state = pc.createDataChannel('state', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    const link: Link = { pc, events, state, pendingIce: [] };
    this.links.set(peerId, link);

    for (const ch of [events, state]) {
      ch.onmessage = (e) => {
        try {
          this.h.onGameMsg(peerId, JSON.parse(String(e.data)) as GameMsg);
        } catch {
          /* ignore malformed packets */
        }
      };
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) this.signal(peerId, { kind: 'ice', candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.links.get(peerId) !== link) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.dropLink(peerId);
        // retry while the peer is still around
        const t = window.setTimeout(() => {
          this.retryTimers.delete(t);
          this.ensureLinks();
        }, 2000);
        this.retryTimers.add(t);
      }
    };

    if (this.selfId < peerId) void this.makeOffer(peerId, link);
    return link;
  }

  private async makeOffer(peerId: number, link: Link): Promise<void> {
    const offer = await link.pc.createOffer();
    await link.pc.setLocalDescription(offer);
    this.signal(peerId, { kind: 'offer', sdp: offer.sdp ?? '' });
  }

  private async onSignal(from: number, data: SignalData): Promise<void> {
    let link = this.links.get(from);
    if (data.kind === 'offer') {
      // A fresh offer on a link that already negotiated means the other side restarted it.
      if (link?.pc.remoteDescription) {
        this.dropLink(from);
        link = undefined;
      }
      link ??= this.createLink(from);
      await link.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      const answer = await link.pc.createAnswer();
      await link.pc.setLocalDescription(answer);
      this.signal(from, { kind: 'answer', sdp: answer.sdp ?? '' });
      await this.flushIce(link);
    } else if (data.kind === 'answer') {
      if (!link || link.pc.signalingState !== 'have-local-offer') return;
      await link.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      await this.flushIce(link);
    } else if (data.kind === 'ice') {
      if (!link) return;
      if (link.pc.remoteDescription) await link.pc.addIceCandidate(data.candidate).catch(() => {});
      else link.pendingIce.push(data.candidate);
    }
  }

  private async flushIce(link: Link): Promise<void> {
    const queued = link.pendingIce.splice(0);
    for (const c of queued) await link.pc.addIceCandidate(c).catch(() => {});
  }

  private dropLink(peerId: number): void {
    const link = this.links.get(peerId);
    if (!link) return;
    this.links.delete(peerId);
    link.pc.onconnectionstatechange = null;
    link.pc.close();
  }

  private closeAllLinks(): void {
    for (const id of [...this.links.keys()]) this.dropLink(id);
    for (const t of this.retryTimers) clearTimeout(t);
    this.retryTimers.clear();
  }
}
