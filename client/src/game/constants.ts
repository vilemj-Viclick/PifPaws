import type { Species } from '../../../shared/protocol';
import { GUN_SIDE } from './tweaks';

// Everything you are likely to tweak lives in tweaks.ts.
export * from './tweaks';

export const ARENA_W = 960;
export const ARENA_H = 540;
export const ANIMAL_R = 22;
export const BULLET_R = 5;
export const STATE_HZ = 20;
/** The blaster is held to one side (see GUN_SIDE in tweaks.ts): bullets fly along a line this far off-centre. */
export const GUN_OFFSET = GUN_SIDE * ANIMAL_R * 0.55;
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
