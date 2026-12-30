import crypto from "node:crypto";
import {
  ROOM_CREATION_LIMIT_PER_MIN,
  generateRoomCode,
  normalizeRoomCode,
} from "@clashforge/shared";
import type { CharacterClassId, WeaponId } from "@clashforge/shared";
import { SlidingWindowRateLimiter } from "../validation/rateLimit.js";
import { Room } from "./Room.js";
import type { RoomMember, SendFn } from "./Room.js";

function createToken(): string {
  return crypto.randomBytes(18).toString("base64url");
}

function createPlayerId(): string {
  return `p_${crypto.randomBytes(6).toString("hex")}`;
}

function createSpectatorId(): string {
  return `s_${crypto.randomBytes(6).toString("hex")}`;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly rateLimiter: SlidingWindowRateLimiter;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private readonly sendFn: SendFn;

  constructor(
    sendFn: SendFn,
    options?: { creationLimitPerMin?: number; sweepIntervalMs?: number },
  ) {
    this.sendFn = sendFn;
    this.rateLimiter = new SlidingWindowRateLimiter(
      options?.creationLimitPerMin ?? ROOM_CREATION_LIMIT_PER_MIN,
      60_000,
    );
    const sweepMs = options?.sweepIntervalMs ?? 15_000;
    this.sweepTimer = setInterval(() => this.sweep(), sweepMs);
    this.sweepTimer.unref?.();
  }

  public get activeRoomCount(): number {
    return this.rooms.size;
  }

  public getRoom(rawCode: string): Room | undefined {
    return this.rooms.get(normalizeRoomCode(rawCode));
  }

  public createRoom(
    clientIp: string,
    weapon: WeaponId = "sword_shield",
    nowMs = Date.now(),
    classId: CharacterClassId = "vanguard",
  ): { room: Room; playerId: string; reconnectToken: string } | { error: "RATE_LIMITED" } {
    if (!this.rateLimiter.allow(clientIp, nowMs)) {
      return { error: "RATE_LIMITED" };
    }

    let code = generateRoomCode();
    let attempts = 0;
    while (this.rooms.has(code) && attempts < 50) {
      code = generateRoomCode();
      attempts += 1;
    }

    const playerId = createPlayerId();
    const reconnectToken = createToken();
    const room = new Room(
      code,
      playerId,
      weapon,
      reconnectToken,
      this.sendFn,
      (destroyedCode) => {
        this.rooms.delete(destroyedCode);
      },
      nowMs,
      classId,
    );
    this.rooms.set(code, room);
    return { room, playerId, reconnectToken };
  }

  public joinRoom(
    rawCode: string,
    weapon: WeaponId = "great_sword",
    reconnectToken?: string,
    nowMs = Date.now(),
    classId: CharacterClassId = "vanguard",
  ):
    | { room: Room; member: RoomMember; reconnected: boolean }
    | { error: "ROOM_NOT_FOUND" | "ROOM_FULL" | "RECONNECT_FAILED" } {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) {
      return { error: "ROOM_NOT_FOUND" };
    }

    if (reconnectToken) {
      const existing = room.findByReconnectToken(reconnectToken);
      if (existing) {
        room.reconnectPlayer(existing.id, nowMs);
        return { room, member: existing, reconnected: true };
      }
      if (!room.canAddPlayer()) {
        return { error: "RECONNECT_FAILED" };
      }
    }

    if (!room.canAddPlayer()) {
      return { error: "ROOM_FULL" };
    }

    const member = room.addPlayer(createPlayerId(), weapon, createToken(), nowMs, classId);
    if (!member) {
      return { error: "ROOM_FULL" };
    }
    return { room, member, reconnected: false };
  }

  public spectateRoom(
    rawCode: string,
    nowMs = Date.now(),
  ):
    | { room: Room; spectatorId: string; spectatorCount: number }
    | { error: "ROOM_NOT_FOUND" | "ROOM_FULL" } {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) {
      return { error: "ROOM_NOT_FOUND" };
    }
    const spectatorId = createSpectatorId();
    if (!room.addSpectator(spectatorId, nowMs)) {
      return { error: "ROOM_FULL" };
    }
    return { room, spectatorId, spectatorCount: room.spectatorCount };
  }

  public sweep(nowMs = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (room.sweepExpired(nowMs)) {
        room.dispose();
        this.rooms.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  public dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
  }
}
