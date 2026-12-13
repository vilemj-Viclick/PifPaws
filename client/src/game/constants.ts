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
/** A Space press made slightly before the gun is ready still fires. */
export const FIRE_BUFFER_MS = 120;
export const RESPAWN_MS = 2000;
export const INVULN_MS = 1500;
export const STATE_HZ = 20;
/** The blaster is held to the animal's right: bullets fly along a line this far off-centre. */
export const GUN_OFFSET = ANIMAL_R * 0.55;
/** After turning to a new direction the animal stays put this long; a quick tap only turns it. */
export const TURN_LOCK_MS = 130;
export const MAX_SHOT_RANGE = 650;
export const TELEPORT_MS = 450;
/** Minimum gap between an arriving bot and any other animal (players get extra room). */
export const SPAWN_CLEAR = ANIMAL_R * 2 + 36;
export const SPAWN_CLEAR_PLAYER = ANIMAL_R * 2 + 90;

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
