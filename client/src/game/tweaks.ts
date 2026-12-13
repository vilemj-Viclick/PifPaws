/**
 * Gameplay knobs - edit freely. Times are in milliseconds, speeds in pixels per second
 * (the arena is 960 x 540 px).
 */

// ---- player ----

/** How fast animals walk. */
export const MOVE_SPEED = 200;

/**
 * Pressing a new direction first turns the animal on the spot. It only starts walking once the key
 * has been held this long, so a quick tap is a pure turn. 0 = walk immediately (turn and move at once).
 */
export const TURN_LOCK_MS = 20;

// ---- weapon ----

/** Which hand holds the blaster: -1 = left-handed (default), 1 = right-handed. */
export const GUN_SIDE: -1 | 1 = -1;

/** Bullets in a clip. */
export const CLIP_SIZE = 6;
/** Time to reload an empty clip. */
export const RELOAD_MS = 3000;
/** How fast bullets fly. */
export const BULLET_SPEED = 560;
/** Minimum time between two shots (one bullet per Space press). */
export const SHOT_COOLDOWN_MS = 170;
/** A Space press made slightly before the gun is ready still fires. */
export const FIRE_BUFFER_MS = 120;

// ---- life and death ----

/** Time dead before coming back. */
export const RESPAWN_MS = 2000;
/**
 * Invulnerable time after a player respawns (bots get no spawn protection). Firing a shot ends it immediately.
 * 0 = no spawn protection.
 */
export const INVULN_MS = 1500;

// ---- bots ----
// Bot timing is random with a bell curve (normal distribution): the MEAN is the typical value and the
// SD (standard deviation, same unit: ms) sets the width. Roughly 2/3 of the values fall within
// mean +/- SD and 95% within mean +/- 2*SD. SD 0 = perfectly regular. (Variance would be SD squared;
// SD is what is used here because it is in milliseconds.) Values are never allowed below a sensible
// minimum, so a large SD cannot produce negative or instant times.

/** Typical time between two shots of a bot while it has a target. Lower mean = more aggressive. */
export const BOT_SHOT_GAP_MEAN_MS = 4000;
export const BOT_SHOT_GAP_SD_MS = 4000;
/** Typical time between two teleports of one bot (each bot rolls its own, so they are never in sync). */
export const BOT_TELEPORT_MEAN_MS = 6000;
export const BOT_TELEPORT_SD_MS = 3000;
/** Typical time a bot needs to take aim after turning toward a target, before its first shot. */
export const BOT_AIM_DELAY_MEAN_MS = 600;
export const BOT_AIM_DELAY_SD_MS = 150;
/** Bots only shoot at targets closer than this (px). */
export const BOT_SHOOTING_RANGE = 450;
/** Chance (0..1) that a bot teleports away when a bullet is about to hit it. */
export const BOT_DODGE_CHANCE = 0.0;
/** Bots may turn to the 4 diagonal directions to shoot. false = only up/down/left/right. */
export const BOT_CAN_SHOOT_DIAGONALLY = false;

/** Lower limits for the random times above. */
export const BOT_MIN_SHOT_GAP_MS = 250;
export const BOT_MIN_TELEPORT_MS = 700;
export const BOT_MIN_AIM_DELAY_MS = 120;

// ---- hit authority (netcode) ----
// One player's browser (the "authority") decides who got hit; everybody else only simulates bullets.

/**
 * The authority judges bullets up to (now - this) so that position updates of laggy players still
 * have time to arrive. Lower = deaths show up faster but laggy players get judged on older data
 * more often (late data is cross-checked afterwards either way).
 */
export const AUTHORITY_HOLDBACK_MS = 60;

// ---- sound ----
// All sounds are synthesised in the browser (client/src/game/audio.ts); there are no audio files.
// Players can also change the volume / mute with the control in the header (remembered per browser).

/** Starting volume, 0..1, until a player changes it. */
export const SOUND_DEFAULT_VOLUME = 0.6;
/** Start muted? */
export const SOUND_DEFAULT_MUTED = false;
/** Relative loudness of each kind of sound, 0..1. */
export const SOUND_VOLUME_SHOT = 0.8;
export const SOUND_VOLUME_TELEPORT = 0.7;
export const SOUND_VOLUME_DEATH = 1.6;
export const SOUND_VOLUME_SPAWN = 0.7;
/** Click of the trigger on an empty clip, and the magazine sound when your reload finishes (own animal only). */
export const SOUND_VOLUME_EMPTY = 0.7;
export const SOUND_VOLUME_RELOAD = 0.8;
/** Sounds of animals other than yours are this much quieter (1 = same as yours). */
export const SOUND_OTHERS_GAIN = 0.7;
