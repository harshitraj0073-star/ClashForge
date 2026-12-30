import {
  DISCONNECT_GRACE_MS,
  EMPTY_ROOM_TTL_MS,
  FIXED_DT_MS,
  MAX_PLAYERS_PER_ROOM,
  ROOM_IDLE_TTL_MS,
  applyWeaponSwap,
  createMatchState,
  createNeutralInput,
  resetForNextRound,
  startMatch,
  stepMatch,
} from "@clashforge/shared";
import type {
  CharacterClassId,
  EmoteId,
  MatchState,
  PlayerInput,
  PlayerSlot,
  RoomPlayerInfo,
  RoomStateSnapshot,
  ServerMessage,
  WeaponId,
} from "@clashforge/shared";

export type SendFn = (playerId: string, message: ServerMessage) => void;

export interface RoomMember {
  id: string;
  slot: PlayerSlot;
  weapon: WeaponId;
  classId: CharacterClassId;
  ready: boolean;
  connected: boolean;
  reconnectToken: string;
  disconnectedAtMs: number | null;
  lastInput: PlayerInput;
  hasAcceptedInput: boolean;
  pendingLight: boolean;
  pendingHeavy: boolean;
  pendingDodge: boolean;
  pendingBlockPress: boolean;
  pendingSkill: boolean;
  lastSeenMs: number;
  rematchRequested: boolean;
}

/**
 * Transport-independent duel room encapsulating authoritative 30 Hz combat state.
 * Designed so Cloudflare Durable Objects can host Room directly without ws coupling.
 */
export class Room {
  private static readonly MAX_CATCHUP_STEPS = 5;
  public static readonly MAX_SPECTATORS = 6;

  public readonly code: string;
  public readonly createdAtMs: number;
  public lastActivityMs: number;
  public hostId: string;
  public match: MatchState | null = null;

  private readonly members = new Map<string, RoomMember>();
  private readonly spectators = new Set<string>();
  private readonly sendFn: SendFn;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickAtMs = 0;
  private accumulatorMs = 0;
  private readonly onDestroy: (code: string) => void;

  constructor(
    code: string,
    hostId: string,
    hostWeapon: WeaponId,
    hostToken: string,
    sendFn: SendFn,
    onDestroy: (code: string) => void,
    nowMs = Date.now(),
    hostClass: CharacterClassId = "vanguard",
  ) {
    this.code = code;
    this.createdAtMs = nowMs;
    this.lastActivityMs = nowMs;
    this.hostId = hostId;
    this.sendFn = sendFn;
    this.onDestroy = onDestroy;

    this.members.set(hostId, {
      id: hostId,
      slot: 0,
      weapon: hostWeapon,
      classId: hostClass,
      ready: false,
      connected: true,
      reconnectToken: hostToken,
      disconnectedAtMs: null,
      lastInput: createNeutralInput(0),
      hasAcceptedInput: false,
      pendingLight: false,
      pendingHeavy: false,
      pendingDodge: false,
      pendingBlockPress: false,
      pendingSkill: false,
      lastSeenMs: nowMs,
      rematchRequested: false,
    });
  }

  public get playerCount(): number {
    return this.members.size;
  }

  public get connectedCount(): number {
    let count = 0;
    for (const m of this.members.values()) {
      if (m.connected) count += 1;
    }
    return count;
  }

  public get spectatorCount(): number {
    return this.spectators.size;
  }

  public addSpectator(spectatorId: string, nowMs = Date.now()): boolean {
    if (this.spectators.size >= Room.MAX_SPECTATORS) return false;
    this.spectators.add(spectatorId);
    this.broadcastRoomState();
    if (this.match) {
      this.sendFn(spectatorId, this.buildSnapshot(nowMs));
    }
    return true;
  }

  public removeSpectator(spectatorId: string): void {
    if (this.spectators.delete(spectatorId)) {
      this.broadcastRoomState();
    }
  }

  public hasPlayer(playerId: string): boolean {
    return this.members.has(playerId);
  }

  public getMember(playerId: string): RoomMember | undefined {
    return this.members.get(playerId);
  }

  public findByReconnectToken(token: string): RoomMember | undefined {
    for (const m of this.members.values()) {
      if (m.reconnectToken === token) return m;
    }
    return undefined;
  }

  public canAddPlayer(): boolean {
    return this.members.size < MAX_PLAYERS_PER_ROOM;
  }

  public addPlayer(
    playerId: string,
    weapon: WeaponId,
    reconnectToken: string,
    nowMs = Date.now(),
    classId: CharacterClassId = "vanguard",
  ): RoomMember | null {
    if (!this.canAddPlayer()) return null;
    this.lastActivityMs = nowMs;

    const usedSlots = new Set<PlayerSlot>();
    for (const m of this.members.values()) usedSlots.add(m.slot);
    const slot: PlayerSlot = usedSlots.has(0) ? 1 : 0;

    const member: RoomMember = {
      id: playerId,
      slot,
      weapon,
      classId,
      ready: false,
      connected: true,
      reconnectToken,
      disconnectedAtMs: null,
      lastInput: createNeutralInput(0),
      hasAcceptedInput: false,
      pendingLight: false,
      pendingHeavy: false,
      pendingDodge: false,
      pendingBlockPress: false,
      pendingSkill: false,
      lastSeenMs: nowMs,
      rematchRequested: false,
    };
    this.members.set(playerId, member);
    return member;
  }

  public reconnectPlayer(playerId: string, nowMs = Date.now()): RoomMember | null {
    const m = this.members.get(playerId);
    if (!m) return null;
    m.connected = true;
    m.disconnectedAtMs = null;
    m.lastInput = createNeutralInput(0); // a reloaded tab restarts seq at 0
    m.hasAcceptedInput = false;
    this.clearPendingInputs(m);
    if (this.match) {
      const fighter = this.match.fighters[m.slot];
      if (fighter) {
        fighter.lastProcessedInputSeq = 0;
      }
    }
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;
    this.broadcast({ type: "PLAYER_RECONNECTED", playerId });
    this.broadcastRoomState();
    if (this.match) {
      this.sendFn(playerId, this.buildSnapshot(nowMs));
    }
    return m;
  }

  public markDisconnected(playerId: string, nowMs = Date.now()): void {
    const m = this.members.get(playerId);
    if (!m) return;
    m.connected = false;
    m.disconnectedAtMs = nowMs;
    m.lastInput = createNeutralInput(m.lastInput.seq);
    this.clearPendingInputs(m);
    this.lastActivityMs = nowMs;
    this.broadcast({
      type: "PLAYER_DISCONNECTED",
      playerId,
      graceMs: DISCONNECT_GRACE_MS,
    });
    this.broadcastRoomState();
  }

  public removePlayer(playerId: string, nowMs = Date.now()): void {
    this.members.delete(playerId);
    this.lastActivityMs = nowMs;

    if (this.members.size === 0) {
      this.stopTickLoop();
      this.onDestroy(this.code);
      return;
    }

    const remaining = Array.from(this.members.values())[0];
    if (remaining && this.hostId === playerId) {
      this.hostId = remaining.id;
    }

    // If a match was running, stop and return remaining player to lobby.
    if (this.match && this.match.phase !== "LOBBY") {
      this.stopTickLoop();
      this.match = null;
      if (remaining) {
        remaining.ready = false;
        remaining.rematchRequested = false;
      }
    }
    this.broadcastRoomState();
  }

  public selectWeapon(playerId: string, weapon: WeaponId, nowMs = Date.now()): boolean {
    const m = this.members.get(playerId);
    if (!m) return false;
    if (this.match && (this.match.phase === "ACTIVE" || this.match.phase === "COUNTDOWN")) {
      return false;
    }
    m.weapon = weapon;
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;
    if (this.match) {
      this.match = applyWeaponSwap(this.match, playerId, weapon);
      this.broadcast(this.buildSnapshot(nowMs));
    }
    this.broadcastRoomState();
    return true;
  }

  public setReady(playerId: string, ready: boolean, nowMs = Date.now()): void {
    const m = this.members.get(playerId);
    if (!m) return;
    m.ready = ready;
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;

    // Between-round quick advance
    if (this.match && this.match.phase === "ROUND_END" && ready) {
      this.match.betweenRoundReady[m.slot] = true;
      if (this.match.betweenRoundReady[0] && this.match.betweenRoundReady[1]) {
        this.match = resetForNextRound(this.match, this.match.roundNumber + 1, false);
        this.resetMemberReady();
        this.clearAllPendingInputs();
        this.broadcast({
          type: "ROUND_START",
          roundNumber: this.match.roundNumber,
          countdownMs: this.match.phaseTimerMs,
        });
        this.broadcast(this.buildSnapshot(nowMs));
        return;
      }
      this.broadcastRoomState();
      this.broadcast(this.buildSnapshot(nowMs));
      return;
    }

    this.broadcastRoomState();

    // Start match when both players are present, connected, and ready in LOBBY.
    if ((!this.match || this.match.phase === "LOBBY") && this.members.size === 2) {
      const list = Array.from(this.members.values()).sort((a, b) => a.slot - b.slot);
      const p0 = list[0];
      const p1 = list[1];
      if (p0 && p1 && p0.ready && p1.ready && p0.connected && p1.connected) {
        this.match = startMatch(createMatchState(p0.id, p0.weapon, p1.id, p1.weapon, p0.classId, p1.classId));
        this.resetMemberReady();
        this.clearAllPendingInputs();
        this.broadcastRoomState();
        this.broadcast({
          type: "ROUND_START",
          roundNumber: this.match.roundNumber,
          countdownMs: this.match.phaseTimerMs,
        });
        this.broadcast(this.buildSnapshot(nowMs));
        this.startTickLoop();
      }
    }
  }

  public requestRematch(playerId: string, nowMs = Date.now()): void {
    const m = this.members.get(playerId);
    if (!m || !this.match || this.match.phase !== "MATCH_END") return;
    m.rematchRequested = true;
    m.ready = true;
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;

    const list = Array.from(this.members.values()).sort((a, b) => a.slot - b.slot);
    if (list.length === 2 && list.every((p) => p.rematchRequested && p.connected)) {
      const p0 = list[0]!;
      const p1 = list[1]!;
      p0.rematchRequested = false;
      p1.rematchRequested = false;
      this.resetMemberReady();
      this.clearAllPendingInputs();
      this.match = startMatch(createMatchState(p0.id, p0.weapon, p1.id, p1.weapon, p0.classId, p1.classId));
      this.broadcastRoomState();
      this.broadcast({
        type: "ROUND_START",
        roundNumber: this.match.roundNumber,
        countdownMs: this.match.phaseTimerMs,
      });
      this.broadcast(this.buildSnapshot(nowMs));
      this.startTickLoop();
    } else {
      this.broadcastRoomState();
    }
  }

  public submitInput(playerId: string, input: PlayerInput, nowMs = Date.now()): void {
    const m = this.members.get(playerId);
    if (!m) return;
    if (m.hasAcceptedInput && input.seq <= m.lastInput.seq) return;
    m.hasAcceptedInput = true;
    // Latch one-shot edge triggers so a later packet before the next tick cannot erase them.
    m.pendingLight = m.pendingLight || input.attackLight;
    m.pendingHeavy = m.pendingHeavy || input.attackHeavy;
    m.pendingDodge = m.pendingDodge || input.dodge;
    if (input.blockHeld && !m.lastInput.blockHeld) {
      m.pendingBlockPress = true;
    }
    if (input.skill) {
      m.pendingSkill = true;
    }
    m.lastInput = input;
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;
  }

  public startTickLoop(): void {
    if (this.tickTimer) return;
    this.lastTickAtMs = performance.now();
    this.accumulatorMs = 0;
    this.tickTimer = setInterval(() => {
      const nowPerf = performance.now();
      const elapsedMs = Math.max(0, nowPerf - this.lastTickAtMs);
      this.lastTickAtMs = nowPerf;
      this.accumulatorMs += elapsedMs;

      let steps = 0;
      while (this.accumulatorMs >= FIXED_DT_MS && steps < Room.MAX_CATCHUP_STEPS) {
        this.accumulatorMs -= FIXED_DT_MS;
        steps += 1;
        this.stepOnce(Date.now());
      }

      if (steps >= Room.MAX_CATCHUP_STEPS && this.accumulatorMs >= FIXED_DT_MS) {
        console.warn(
          `[clashforge-server] room ${this.code} dropped ${Math.round(this.accumulatorMs)}ms catch-up backlog`,
        );
        this.accumulatorMs = 0;
      }
    }, Math.max(10, Math.floor(FIXED_DT_MS * 0.5)));
  }

  public stopTickLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.accumulatorMs = 0;
  }

  public stepOnce(nowMs = Date.now()): void {
    if (!this.match) return;
    const prevPhase = this.match.phase;
    const inputs: Record<string, PlayerInput> = {};
    for (const m of this.members.values()) {
      inputs[m.id] = {
        ...m.lastInput,
        attackLight: m.pendingLight || m.lastInput.attackLight,
        attackHeavy: m.pendingHeavy || m.lastInput.attackHeavy,
        dodge: m.pendingDodge || m.lastInput.dodge,
        blockHeld: m.pendingBlockPress || m.lastInput.blockHeld,
        skill: Boolean(m.pendingSkill || m.lastInput.skill),
      };
    }

    const result = stepMatch(this.match, inputs, FIXED_DT_MS);
    this.match = result.nextState;

    // Clear latched one-shot edge triggers after the tick consumes them.
    for (const m of this.members.values()) {
      this.clearPendingInputs(m);
      m.lastInput = {
        ...m.lastInput,
        attackLight: false,
        attackHeavy: false,
        dodge: false,
        skill: false,
      };
    }

    for (const event of result.events) {
      this.broadcast({ type: "COMBAT_EVENT", event });
    }

    if (prevPhase === "ACTIVE" && this.match.phase === "ROUND_END") {
      this.broadcast({
        type: "ROUND_END",
        roundNumber: this.match.roundNumber,
        winnerId: this.match.lastRoundWinnerId,
        reason: this.match.lastRoundReason ?? "DRAW",
        roundsWon: [this.match.fighters[0].roundsWon, this.match.fighters[1].roundsWon],
      });
      this.broadcastRoomState();
    } else if (prevPhase === "ACTIVE" && this.match.phase === "MATCH_END") {
      this.broadcast({
        type: "ROUND_END",
        roundNumber: this.match.roundNumber,
        winnerId: this.match.lastRoundWinnerId,
        reason: this.match.lastRoundReason ?? "KO",
        roundsWon: [this.match.fighters[0].roundsWon, this.match.fighters[1].roundsWon],
      });
      this.broadcast({
        type: "MATCH_END",
        winnerId: this.match.matchWinnerId,
        roundsWon: [this.match.fighters[0].roundsWon, this.match.fighters[1].roundsWon],
      });
      this.broadcastRoomState();
      this.stopTickLoop();
    } else if (prevPhase === "ROUND_END" && this.match.phase === "COUNTDOWN") {
      this.broadcast({
        type: "ROUND_START",
        roundNumber: this.match.roundNumber,
        countdownMs: this.match.phaseTimerMs,
      });
      this.broadcastRoomState();
    }

    this.broadcast(this.buildSnapshot(nowMs));
  }

  public sweepExpired(nowMs = Date.now()): boolean {
    // Expire disconnected players past grace period.
    for (const m of Array.from(this.members.values())) {
      if (!m.connected && m.disconnectedAtMs !== null) {
        if (nowMs - m.disconnectedAtMs >= DISCONNECT_GRACE_MS) {
          this.removePlayer(m.id, nowMs);
        }
      }
    }

    if (this.members.size === 0) {
      this.stopTickLoop();
      return true;
    }

    const emptyForMs = this.connectedCount === 0 ? nowMs - this.lastActivityMs : 0;
    const idleForMs = nowMs - this.lastActivityMs;
    if (emptyForMs >= EMPTY_ROOM_TTL_MS || idleForMs >= ROOM_IDLE_TTL_MS) {
      this.stopTickLoop();
      return true;
    }

    return false;
  }

  public getSnapshotInfo(): RoomStateSnapshot {
    const players: RoomPlayerInfo[] = Array.from(this.members.values())
      .sort((a, b) => a.slot - b.slot)
      .map((m) => {
        const fighter = this.match?.fighters.find((f) => f.id === m.id);
        return {
          id: m.id,
          slot: m.slot,
          weapon: m.weapon,
          classId: m.classId,
          ready: m.ready,
          connected: m.connected,
          roundsWon: fighter?.roundsWon ?? 0,
        };
      });

    return {
      roomCode: this.code,
      phase: this.match?.phase ?? "LOBBY",
      roundNumber: this.match?.roundNumber ?? 1,
      players,
      hostId: this.hostId,
      spectatorCount: this.spectators.size,
    };
  }

  public buildSnapshot(nowMs = Date.now()): ServerMessage {
    const m = this.match!;
    return {
      type: "SNAPSHOT",
      tick: m.tick,
      serverTimeMs: nowMs,
      phase: m.phase,
      roundNumber: m.roundNumber,
      phaseTimerMs: m.phaseTimerMs,
      fighters: [m.fighters[0], m.fighters[1]],
      lastRoundWinnerId: m.lastRoundWinnerId,
      lastRoundReason: m.lastRoundReason,
      matchWinnerId: m.matchWinnerId,
      betweenRoundReady: [m.betweenRoundReady[0], m.betweenRoundReady[1]],
    };
  }

  public broadcastRoomState(): void {
    this.broadcast({ type: "ROOM_STATE", room: this.getSnapshotInfo() });
  }

  public broadcastEmote(playerId: string, emoteId: EmoteId, nowMs = Date.now()): void {
    const m = this.members.get(playerId);
    if (!m) return;
    m.lastSeenMs = nowMs;
    this.lastActivityMs = nowMs;
    this.broadcast({
      type: "EMOTE_BROADCAST",
      senderId: m.id,
      slot: m.slot,
      emoteId,
    });
  }

  public broadcast(message: ServerMessage): void {
    for (const m of this.members.values()) {
      if (m.connected) {
        this.sendFn(m.id, message);
      }
    }
    for (const spectatorId of this.spectators) {
      this.sendFn(spectatorId, message);
    }
  }

  public dispose(): void {
    this.stopTickLoop();
    this.members.clear();
    this.spectators.clear();
  }

  private resetMemberReady(): void {
    for (const m of this.members.values()) {
      m.ready = false;
    }
  }

  private clearPendingInputs(m: RoomMember): void {
    m.pendingLight = false;
    m.pendingHeavy = false;
    m.pendingDodge = false;
    m.pendingBlockPress = false;
    m.pendingSkill = false;
  }

  private clearAllPendingInputs(): void {
    for (const m of this.members.values()) {
      this.clearPendingInputs(m);
    }
  }
}
