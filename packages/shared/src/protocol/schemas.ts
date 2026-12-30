import { z } from "zod";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../constants/roomCode.js";

const roomCodeRegex = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export const WeaponIdSchema = z.enum(["sword_shield", "great_sword", "iron_gauntlets", "battle_axe"]);
export const CharacterClassIdSchema = z.enum(["duelist", "vanguard", "juggernaut"]);
export const EmoteIdSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type EmoteId = z.infer<typeof EmoteIdSchema>;
export const AttackKindSchema = z.enum(["light", "heavy"]);
export const MatchPhaseSchema = z.enum([
  "LOBBY",
  "COUNTDOWN",
  "ACTIVE",
  "ROUND_END",
  "MATCH_END",
]);
export const FighterActionStateSchema = z.enum([
  "IDLE",
  "MOVE",
  "DODGE",
  "ATTACK_STARTUP",
  "ATTACK_ACTIVE",
  "ATTACK_RECOVERY",
  "BLOCK",
  "PARRY_WINDOW",
  "HIT_STUN",
  "GUARD_BROKEN",
  "PARRY_STAGGER",
  "KO",
  "VICTORY",
]);
export const CombatEventTypeSchema = z.enum([
  "ATTACK_START",
  "HIT",
  "BLOCKED",
  "PARRY",
  "GUARD_BREAK",
  "DODGE",
  "KO",
]);

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(roomCodeRegex, "Invalid 6-character room code");

export const PlayerInputSchema = z
  .object({
    seq: z.number().int().min(0).max(2_000_000_000),
    moveX: z.number().finite().min(-1).max(1),
    moveZ: z.number().finite().min(-1).max(1),
    attackLight: z.boolean(),
    attackHeavy: z.boolean(),
    blockHeld: z.boolean(),
    dodge: z.boolean(),
    skill: z.boolean().optional(),
  })
  .strict();

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("CREATE_ROOM"),
      weapon: WeaponIdSchema.optional(),
      classId: CharacterClassIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("JOIN_ROOM"),
      roomCode: RoomCodeSchema,
      weapon: WeaponIdSchema.optional(),
      classId: CharacterClassIdSchema.optional(),
      reconnectToken: z.string().min(8).max(128).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("SELECT_WEAPON"),
      weapon: WeaponIdSchema,
      classId: CharacterClassIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("SET_READY"),
      ready: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("INPUT"),
      input: PlayerInputSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("REMATCH_REQUEST"),
    })
    .strict(),
  z
    .object({
      type: z.literal("LEAVE_ROOM"),
    })
    .strict(),
  z
    .object({
      type: z.literal("PING"),
      clientTimeMs: z.number().finite().min(0),
    })
    .strict(),
  z
    .object({
      type: z.literal("EMOTE"),
      emoteId: EmoteIdSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("SPECTATE_ROOM"),
      roomCode: RoomCodeSchema,
    })
    .strict(),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const FighterStateSchema = z.object({
  id: z.string(),
  slot: z.union([z.literal(0), z.literal(1)]),
  weapon: WeaponIdSchema,
  classId: CharacterClassIdSchema.default("vanguard"),
  x: z.number().finite(),
  z: z.number().finite(),
  vx: z.number().finite(),
  vz: z.number().finite(),
  facing: z.number().finite(),
  hp: z.number().finite(),
  maxHp: z.number().finite(),
  stamina: z.number().finite(),
  maxStamina: z.number().finite(),
  skillCooldownMs: z.number().finite().default(0),
  skillActiveMs: z.number().finite().default(0),
  action: FighterActionStateSchema,
  actionTimerMs: z.number().finite(),
  actionDurationMs: z.number().finite(),
  activeAttack: AttackKindSchema.nullable(),
  hasHitThisSwing: z.boolean(),
  dodgeCooldownMs: z.number().finite(),
  staminaRegenDelayMs: z.number().finite(),
  parryCooldownMs: z.number().finite(),
  prevBlockHeld: z.boolean(),
  dodgeDirX: z.number().finite(),
  dodgeDirZ: z.number().finite(),
  lastProcessedInputSeq: z.number().int(),
  roundsWon: z.number().int(),
});

export const RoomPlayerInfoSchema = z.object({
  id: z.string(),
  slot: z.union([z.literal(0), z.literal(1)]),
  weapon: WeaponIdSchema,
  classId: CharacterClassIdSchema.optional(),
  ready: z.boolean(),
  connected: z.boolean(),
  roundsWon: z.number().int(),
});

export const RoomStateSnapshotSchema = z.object({
  roomCode: z.string(),
  phase: MatchPhaseSchema,
  roundNumber: z.number().int(),
  players: z.array(RoomPlayerInfoSchema),
  hostId: z.string(),
  spectatorCount: z.number().int().min(0).default(0),
});

export const CombatEventSchema = z.object({
  eventId: z.number().int(),
  tick: z.number().int(),
  type: CombatEventTypeSchema,
  actorId: z.string(),
  targetId: z.string().nullable(),
  attackKind: AttackKindSchema.optional(),
  damage: z.number().finite().optional(),
  staminaDelta: z.number().finite().optional(),
  x: z.number().finite(),
  z: z.number().finite(),
});

export const ErrorCodeSchema = z.enum([
  "INVALID_MESSAGE",
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "INVALID_ROOM_CODE",
  "NOT_IN_ROOM",
  "RATE_LIMITED",
  "INVALID_ACTION",
  "PAYLOAD_TOO_LARGE",
  "RECONNECT_FAILED",
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ROOM_CREATED"),
    roomCode: z.string(),
    playerId: z.string(),
    slot: z.union([z.literal(0), z.literal(1)]),
    reconnectToken: z.string(),
    room: RoomStateSnapshotSchema,
  }),
  z.object({
    type: z.literal("ROOM_JOINED"),
    roomCode: z.string(),
    playerId: z.string(),
    slot: z.union([z.literal(0), z.literal(1)]),
    reconnectToken: z.string(),
    reconnected: z.boolean(),
    room: RoomStateSnapshotSchema,
  }),
  z.object({
    type: z.literal("ROOM_STATE"),
    room: RoomStateSnapshotSchema,
  }),
  z.object({
    type: z.literal("SNAPSHOT"),
    tick: z.number().int(),
    serverTimeMs: z.number().finite(),
    phase: MatchPhaseSchema,
    roundNumber: z.number().int(),
    phaseTimerMs: z.number().finite(),
    fighters: z.tuple([FighterStateSchema, FighterStateSchema]),
    lastRoundWinnerId: z.string().nullable(),
    lastRoundReason: z.enum(["KO", "TIMEOUT", "DRAW", "FORFEIT"]).nullable(),
    matchWinnerId: z.string().nullable(),
    betweenRoundReady: z.tuple([z.boolean(), z.boolean()]),
  }),
  z.object({
    type: z.literal("COMBAT_EVENT"),
    event: CombatEventSchema,
  }),
  z.object({
    type: z.literal("ROUND_START"),
    roundNumber: z.number().int(),
    countdownMs: z.number().finite(),
  }),
  z.object({
    type: z.literal("ROUND_END"),
    roundNumber: z.number().int(),
    winnerId: z.string().nullable(),
    reason: z.enum(["KO", "TIMEOUT", "DRAW", "FORFEIT"]),
    roundsWon: z.tuple([z.number().int(), z.number().int()]),
  }),
  z.object({
    type: z.literal("MATCH_END"),
    winnerId: z.string().nullable(),
    roundsWon: z.tuple([z.number().int(), z.number().int()]),
  }),
  z.object({
    type: z.literal("PLAYER_DISCONNECTED"),
    playerId: z.string(),
    graceMs: z.number().finite(),
  }),
  z.object({
    type: z.literal("PLAYER_RECONNECTED"),
    playerId: z.string(),
  }),
  z.object({
    type: z.literal("PONG"),
    clientTimeMs: z.number().finite(),
    serverTimeMs: z.number().finite(),
  }),
  z.object({
    type: z.literal("EMOTE_BROADCAST"),
    senderId: z.string(),
    slot: z.union([z.literal(0), z.literal(1)]),
    emoteId: EmoteIdSchema,
  }),
  z.object({
    type: z.literal("SPECTATOR_JOINED"),
    roomCode: z.string(),
    room: RoomStateSnapshotSchema,
    spectatorCount: z.number().int().min(0),
  }),
  z.object({
    type: z.literal("ERROR"),
    code: ErrorCodeSchema,
    message: z.string(),
  }),
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;
