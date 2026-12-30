export const ARENA_RADIUS = 8.0;
export const FIGHTER_RADIUS = 0.55;
export const FIGHTER_HEIGHT = 1.8;

/** Fixed server simulation tick rate (Hz). */
export const SERVER_TICK_RATE = 30;
/** Fixed simulation step duration in milliseconds (33.333... ms). */
export const FIXED_DT_MS = 1000 / SERVER_TICK_RATE;
/** Fixed simulation step duration in seconds. */
export const FIXED_DT_SEC = 1 / SERVER_TICK_RATE;

/** Base movement speed in meters per second. */
export const BASE_MOVE_SPEED = 4.6;
/** Movement speed multiplier while holding block. */
export const BLOCK_MOVE_MULTIPLIER = 0.42;

/** Dodge / dash parameters. */
export const DODGE_SPEED = 11.5;
export const DODGE_DURATION_MS = 240;
export const DODGE_IFRAME_MS = 210;
export const DODGE_COOLDOWN_MS = 650;
export const DODGE_STAMINA_COST = 24;
export const PHANTOM_STEP_SPEED_MULTIPLIER = 1.45;

/** Health and stamina baseline. */
export const MAX_HP = 100;
export const MAX_STAMINA = 100;
export const STAMINA_REGEN_PER_SEC = 28;
export const STAMINA_REGEN_DELAY_MS = 550;
export const BLOCK_STAMINA_REGEN_MULTIPLIER = 0.35;

/** Parry & guard-break timing rules (server-authoritative). */
export const PARRY_WINDOW_MS = 200; // 6 ticks at 30 Hz
export const PARRY_STAMINA_COST = 6;
export const PARRY_REWARD_STAMINA = 18;
export const GUARD_BREAK_STUN_MS = 1250;
export const DEFAULT_HIT_STUN_MS = 260;
export const HEAVY_HIT_STUN_MS = 380;

/** Match & round pacing. */
export const ROUND_DURATION_MS = 75_000;
export const COUNTDOWN_DURATION_MS = 3_000;
export const ROUND_END_DURATION_MS = 4_500;
export const ROUNDS_TO_WIN = 2; // Best of 3

/** Spawn positions on the X axis facing each other. */
export const SPAWN_DISTANCE = 3.2;

/** Networking & room lifecycle. */
export const DISCONNECT_GRACE_MS = 15_000;
export const EMPTY_ROOM_TTL_MS = 120_000;
export const ROOM_IDLE_TTL_MS = 1_800_000;
export const MAX_PLAYERS_PER_ROOM = 2;
export const MAX_WS_PAYLOAD_BYTES = 4096;
export const ROOM_CREATION_LIMIT_PER_MIN = 15;
