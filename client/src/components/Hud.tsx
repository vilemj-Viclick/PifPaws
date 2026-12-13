import { useEffect, useRef } from 'react';
import { SPECIES } from '../../../shared/protocol';
import { ANIMAL_LOOK, CLIP_SIZE } from '../game/constants';
import { drawAnimal } from '../game/draw';
import type { HudSnapshot } from '../game/engine';
import type { PeerInfo } from '../../../shared/protocol';
import type { LinkState } from '../net/mesh';

function Portrait({ slot, size }: { slot: number; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = size * dpr;
    c.height = size * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    drawAnimal(ctx, SPECIES[slot]!, size / 2, size / 2 + 2, size * 0.3, Math.PI / 2, { gun: false });
  }, [slot, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} />;
}

/**
 * One status tile per animal. The tile of the animal you control is always
 * first (bottom-left) and larger; spectators see slot order.
 */
export function Hud({ snapshot, owners, links }: { snapshot: HudSnapshot; owners: PeerInfo[]; links: Record<number, LinkState> }) {
  const ordered = [...snapshot].sort((a, b) => Number(b.mine) - Number(a.mine) || a.slot - b.slot);
  return (
    <div className="hud">
      {ordered.map((a) => {
        const species = SPECIES[a.slot]!;
        const look = ANIMAL_LOOK[species];
        const reloading = a.reload >= 0;
        // how we are connected to the player of this animal: direct (peer-to-peer) or relayed through the server
        const owner = owners.find((p) => p.slot === a.slot);
        const link = !a.mine && owner ? links[owner.id] : undefined;
        return (
          <div
            key={a.slot}
            className={`tile${a.mine ? ' mine' : ''}${a.occupied ? '' : ' npc'}${a.alive ? '' : ' dead'}`}
            style={{ ['--accent' as string]: look.color }}
          >
            <Portrait slot={a.slot} size={a.mine ? 84 : 60} />
            <div className="info">
              <div className="name">
                {look.name}
                <span className="tag">{a.mine ? 'you' : a.occupied ? 'player' : 'bot'}</span>
                {a.authority && (
                  <span className="tag auth" title="This player's browser is the current authority: it decides who got hit and runs the bots">
                    server
                  </span>
                )}
                {link && (
                  <span className={`tag link ${link}`} title={link === 'direct' ? 'Direct peer-to-peer connection' : link === 'relayed' ? 'No direct connection possible: relayed through the server' : 'Connecting directly...'}>
                    {link}
                  </span>
                )}
              </div>
              {a.occupied && <div className="frags">★ {a.frags}</div>}
              {(

                <div className="ammo">
                  {reloading ? (
                    <div className="reload" title="Reloading">
                      <div style={{ width: `${Math.round(a.reload * 100)}%` }} />
                    </div>
                  ) : (
                    Array.from({ length: CLIP_SIZE }, (_, i) => <i key={i} className={i < a.ammo ? 'full' : ''} />)
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
