import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_PLAYERS, type PeerInfo } from '../../shared/protocol';
import { Hud } from './components/Hud';
import { Game, type HudSnapshot } from './game/engine';
import { ARENA_H, ARENA_W } from './game/constants';
import { Mesh, type LinkState, type MeshStatus } from './net/mesh';

const KEY_MAP: Record<string, 'left' | 'right' | 'up' | 'down' | 'fire'> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Space: 'fire',
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const meshRef = useRef<Mesh | null>(null);
  const [status, setStatus] = useState<MeshStatus>('connecting');
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [selfId, setSelfId] = useState(0);
  const [hud, setHud] = useState<HudSnapshot>([]);
  const [denied, setDenied] = useState(false);
  const [links, setLinks] = useState<Record<number, LinkState>>({});

  useEffect(() => {
    const canvas = canvasRef.current!;
    const mesh = new Mesh({
      onRoster: (id, list) => {
        setSelfId(id);
        setPeers(list);
        setDenied(false);
        game.setRoster(id, list);
      },
      onGameMsg: (from, msg) => game.handleMessage(from, msg),
      onStatus: setStatus,
      onJoinDenied: () => setDenied(true),
      onLinkStates: setLinks,
    });
    const game = new Game(canvas, mesh, mesh.clock.now, () => mesh.clock.synced, setHud);
    gameRef.current = game;
    meshRef.current = mesh;
    if (location.search.includes('debug')) (window as unknown as { __game?: Game }).__game = game; // for browser tests
    game.start();
    mesh.connect();

    const clearKeys = () => Object.keys(game.keys).forEach((k) => (game.keys[k as keyof typeof game.keys] = false));
    const onEscape = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.repeat || game.mySlot === null) return;
      mesh.leave();
      clearKeys();
    };
    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      const k = KEY_MAP[e.code];
      if (!k || game.mySlot === null) return;
      e.preventDefault();
      if (k === 'fire') {
        if (down && !e.repeat) game.pressFire();
        return;
      }
      game.keys[k] = down;
    };
    const kd = onKey(true);
    const ku = onKey(false);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('keydown', onEscape);
    window.addEventListener('blur', clearKeys);
    const onVisibility = () => {
      if (document.hidden) clearKeys();
      else game.resume(); // catch up immediately
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('keydown', onEscape);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', onVisibility);
      game.stop();
      mesh.close();
    };
  }, []);

  const me = peers.find((p) => p.id === selfId);
  const playing = !!me && me.slot !== null;
  const taken = peers.filter((p) => p.slot !== null).length;
  const full = taken >= MAX_PLAYERS;

  const join = useCallback(() => meshRef.current?.join(), []);
  const leave = useCallback(() => {
    meshRef.current?.leave();
    const g = gameRef.current;
    if (g) Object.keys(g.keys).forEach((k) => (g.keys[k as keyof typeof g.keys] = false));
  }, []);

  return (
    <div className="app">
      <header>
        <h1>PifPaws</h1>
        <span className="sub">
          {playing ? 'Arrow keys to move · Space to shoot · Esc to leave' : `${taken}/${MAX_PLAYERS} players in the arena`}
        </span>
        {playing && (
          <button className="ghost" onClick={leave}>
            Leave
          </button>
        )}
      </header>

      <div className="stage" style={{ aspectRatio: `${ARENA_W} / ${ARENA_H}` }}>
        <canvas ref={canvasRef} />
        {status === 'connecting' && <div className="banner">Connecting…</div>}
        {status === 'closed' && (
          <div className="banner">
            Disconnected from the server.{' '}
            <button onClick={() => location.reload()}>Reload</button>
          </div>
        )}
        {status === 'online' && !playing && (
          <div className="overlay">
            <button className="join" onClick={join} disabled={full}>
              {full ? 'Arena full' : 'Join'}
            </button>
            {denied && <p>Someone took the last slot first - try again in a moment.</p>}
          </div>
        )}
      </div>

      <Hud snapshot={hud} owners={peers} links={links} />
    </div>
  );
}
