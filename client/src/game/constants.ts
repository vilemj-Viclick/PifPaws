import type { Species } from '../../../shared/protocol';

export const ARENA_W = 960;
export const ARENA_H = 540;
export const ANIMAL_R = 22;
export const BULLET_R = 5;
export const BULLET_SPEED = 560; // px/s
export const MOVE_SPEED = 200; // px/s
export const CLIP_SIZE = 6;
export const RELOAD_MS = 1500;
export const SHOT_COOLDOWN_MS = 170;
export const RESPAWN_MS = 2000;
export const INVULN_MS = 1500;
export const STATE_HZ = 20;
/** Unplayed animals teleport to a new spot every NPC_PERIOD_MS. */
export const NPC_PERIOD_MS = 3200;
export const NPC_TELEPORT_MS = 450;

export interface AnimalLook {
  name: string;
  /** main body colour */
  color: string;
  /** outline / shading colour */
  dark: string;
  /** belly / muzzle highlight */
  light: string;
}

// Colours are deliberately far apart: green / violet / red-orange / grey-brown.
export const ANIMAL_LOOK: Record<Species, AnimalLook> = {
  frog: { name: 'Frog', color: '#4cc54a', dark: '#1f7a2a', light: '#c8f5a8' },
  cat: { name: 'Cat', color: '#9b7bff', dark: '#5a3fc0', light: '#e3d9ff' },
  squirrel: { name: 'Squirrel', color: '#e8553c', dark: '#9c2a1a', light: '#ffd9b8' },
  hedgehog: { name: 'Hedgehog', color: '#8a7f78', dark: '#4a4039', light: '#e9d3b4' },
};
