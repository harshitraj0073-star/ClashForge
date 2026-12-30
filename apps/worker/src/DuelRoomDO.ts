import {
  ClientMessageSchema,
  DISCONNECT_GRACE_MS,
  FIXED_DT_MS,
  MAX_PLAYERS_PER_ROOM,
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

const MAX_SPECTATORS = 6;
const INPUT_MAX_PER_SEC = 90;
const EMOTE_WINDOW_MS = 1_200;

class SlidingWindowRateLimiter {
  private readonly hits: number[] = [];

  constructor(
    private readonly maxEvents: number,
    private readonly windowMs: number,
  ) {}

  allow(nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    while (this.hits.length > 0 && this.hits[0]! <= cutoff) {
      this.hits.shift();
    }
    if (this.hits.length >= this.maxEvents) {
      return false;
    }
    this.hits.push(nowMs);
    return true;
  }
}

interface Member {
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
  ws: WebSocket | null;
}

interface Session {
  id: string;
  role: "player" | "spectator";
  inputLimiter: SlidingWindowRateLimiter;
  emoteLimiter: SlidingWindowRateLimiter;
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Cloudflare Durable Object hosting one authoritative 30 Hz ClashForge duel room.
 * Reuses @clashforge/shared simulation & schemas verbatim with zero Node-only `ws` imports.
 */
export class DuelRoomDO implements DurableObject {
  private roomCode = "";
  private hostId = "";
  private match: MatchState | null = null;
  private readonly members = new Map<string, Member>();
  private readonly spectators = new Map<string, WebSocket>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickAtMs = 0;
  private accumulatorMs = 0;

  constructor(_state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const code = (url.searchParams.get("room") ?? "").toUpperCase();
    if (code) {
      this.roomCode = code;
    }

    const upgrade = request.headers.get("Upgrade");
    if (!upgrade || upgrade.toLowerCase() !== "websocket") {
      return new Response(JSON.stringify({ ok: true, roomCode: this.roomCode }), {
        headers: { "content-type": "application/json" },
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const session: Session = {
      id: "",
      role: "player",
      inputLimiter: new SlidingWindowRateLimiter(INPUT_MAX_PER_SEC, 1_000),
      emoteLimiter: new SlidingWindowRateLimiter(1, EMOTE_WINDOW_MS),
    };

    server.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      this.handleMessage(server, session, event.data);
    });
    server.addEventListener("close", () => {
      this.handleClose(session);
    });
    server.addEventListener("error", () => {
      this.handleClose(session);
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  private send(ws: WebSocket | null, msg: ServerMessage): void {
    if (!ws || ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore closed socket writes
    }
  }

  private broadcast(msg: ServerMessage): void {
    const raw = JSON.stringify(msg);
    for (const m of this.members.values()) {
      if (m.ws && m.ws.readyState === 1) {
        try {
          m.ws.send(raw);
        } catch {
          // Ignore
        }
      }
    }
    for (const ws of this.spectators.values()) {
      if (ws.readyState === 1) {
        try {
          ws.send(raw);
        } catch {
          // Ignore
        }
      }
    }
  }

  private buildRoomState(): RoomStateSnapshot {
    const players: RoomPlayerInfo[] = Array.from(this.members.values())
      .sort((a, b) => a.slot - b.slot)
      .map((m) => ({
        id: m.id,
        slot: m.slot,
        weapon: m.weapon,
        classId: m.classId,
        ready: m.ready,
        connected: m.connected,
        isHost: m.id === this.hostId,
      }));
    return {
      roomCode: this.roomCode,
      phase: this.match ? this.match.phase : "LOBBY",
      players,
      spectatorCount: this.spectators.size,
      roundNumber: this.match ? this.match.roundNumber : 0,
      roundsToWin: 2,
    };
  }

  private buildSnapshot(nowMs = Date.now()): ServerMessage {
    const m = this.match!;
    return {
      type: "SNAPSHOT",
      serverTimeMs: nowMs,
      tick: m.tick,
      phase: m.phase,
      phaseTimerMs: m.phaseTimerMs,
      roundNumber: m.roundNumber,
      fighters: m.fighters,
      betweenRoundReady: m.betweenRoundReady,
    };
  }

  private clearPending(m: Member): void {
    m.pendingLight = false;
    m.pendingHeavy = false;
    m.pendingDodge = false;
    m.pendingBlockPress = false;
    m.pendingSkill = false;
  }

  private clearAllPending(): void {
    for (const m of this.members.values()) {
      this.clearPending(m);
    }
  }

  private handleMessage(ws: WebSocket, session: Session, raw: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.send(ws, { type: "ERROR", code: "INVALID_MESSAGE", message: "Invalid JSON" });
      return;
    }

    const parsed = ClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.send(ws, {
        type: "ERROR",
        code: "INVALID_MESSAGE",
        message: "Malformed message payload",
      });
      return;
    }

    const msg = parsed.data;
    const nowMs = Date.now();

    switch (msg.type) {
      case "PING":
        this.send(ws, { type: "PONG", clientTimeMs: msg.clientTimeMs, serverTimeMs: nowMs });
        return;

      case "CREATE_ROOM": {
        if (this.members.size > 0) {
          this.send(ws, { type: "ERROR", code: "ROOM_FULL", message: "Room already exists" });
          return;
        }
        const playerId = `p_${randomHex(6)}`;
        const token = randomHex(12);
        this.hostId = playerId;
        session.id = playerId;
        session.role = "player";
        this.members.set(playerId, {
          id: playerId,
          slot: 0,
          weapon: msg.weapon,
          classId: msg.classId ?? "vanguard",
          ready: false,
          connected: true,
          reconnectToken: token,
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
          ws,
        });
        this.send(ws, {
          type: "ROOM_CREATED",
          roomCode: this.roomCode,
          playerId,
          slot: 0,
          reconnectToken: token,
          room: this.buildRoomState(),
        });
        return;
      }

      case "JOIN_ROOM": {
        if (msg.reconnectToken) {
          const existing = Array.from(this.members.values()).find(
            (m) => m.reconnectToken === msg.reconnectToken,
          );
          if (existing) {
            existing.ws = ws;
            existing.connected = true;
            existing.disconnectedAtMs = null;
            existing.lastInput = createNeutralInput(0);
            existing.hasAcceptedInput = false;
            this.clearPending(existing);
            if (this.match) {
              const fighter = this.match.fighters[existing.slot];
              if (fighter) fighter.lastProcessedInputSeq = 0;
            }
            existing.lastSeenMs = nowMs;
            session.id = existing.id;
            session.role = "player";
            this.send(ws, {
              type: "ROOM_JOINED",
              roomCode: this.roomCode,
              playerId: existing.id,
              slot: existing.slot,
              reconnectToken: existing.reconnectToken,
              reconnected: true,
              room: this.buildRoomState(),
            });
            this.broadcast({ type: "PLAYER_RECONNECTED", playerId: existing.id });
            this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
            if (this.match) {
              this.send(ws, this.buildSnapshot(nowMs));
            }
            return;
          }
        }

        if (this.members.size === 0) {
          this.send(ws, { type: "ERROR", code: "ROOM_NOT_FOUND", message: "Room not found" });
          return;
        }
        if (this.members.size >= MAX_PLAYERS_PER_ROOM) {
          this.send(ws, { type: "ERROR", code: "ROOM_FULL", message: "Room is full" });
          return;
        }

        const usedSlots = new Set<PlayerSlot>();
        for (const m of this.members.values()) usedSlots.add(m.slot);
        const slot: PlayerSlot = usedSlots.has(0) ? 1 : 0;
        const playerId = `p_${randomHex(6)}`;
        const token = randomHex(12);
        session.id = playerId;
        session.role = "player";
        this.members.set(playerId, {
          id: playerId,
          slot,
          weapon: msg.weapon,
          classId: msg.classId ?? "vanguard",
          ready: false,
          connected: true,
          reconnectToken: token,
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
          ws,
        });

        this.send(ws, {
          type: "ROOM_JOINED",
          roomCode: this.roomCode,
          playerId,
          slot,
          reconnectToken: token,
          reconnected: false,
          room: this.buildRoomState(),
        });
        this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
        return;
      }

      case "SPECTATE_ROOM": {
        if (this.members.size === 0) {
          this.send(ws, { type: "ERROR", code: "ROOM_NOT_FOUND", message: "Room not found" });
          return;
        }
        if (this.spectators.size >= MAX_SPECTATORS) {
          this.send(ws, { type: "ERROR", code: "ROOM_FULL", message: "Spectator limit reached" });
          return;
        }
        const spectatorId = `s_${randomHex(6)}`;
        session.id = spectatorId;
        session.role = "spectator";
        this.spectators.set(spectatorId, ws);
        const room = this.buildRoomState();
        this.send(ws, {
          type: "SPECTATOR_JOINED",
          roomCode: this.roomCode,
          room,
          spectatorCount: this.spectators.size,
        });
        this.broadcast({ type: "ROOM_STATE", room });
        if (this.match) {
          this.send(ws, this.buildSnapshot(nowMs));
        }
        return;
      }

      case "INPUT": {
        if (session.role === "spectator") return;
        if (!session.inputLimiter.allow(nowMs)) return;
        const m = this.members.get(session.id);
        if (!m) return;
        if (m.hasAcceptedInput && msg.input.seq <= m.lastInput.seq) return;
        m.hasAcceptedInput = true;
        m.pendingLight = m.pendingLight || msg.input.attackLight;
        m.pendingHeavy = m.pendingHeavy || msg.input.attackHeavy;
        m.pendingDodge = m.pendingDodge || msg.input.dodge;
        if (msg.input.blockHeld && !m.lastInput.blockHeld) {
          m.pendingBlockPress = true;
        }
        if (msg.input.skill) {
          m.pendingSkill = true;
        }
        m.lastInput = msg.input;
        m.lastSeenMs = nowMs;
        return;
      }

      case "EMOTE": {
        if (session.role === "spectator") return;
        if (!session.emoteLimiter.allow(nowMs)) return;
        const m = this.members.get(session.id);
        if (!m) return;
        m.lastSeenMs = nowMs;
        const emoteId: EmoteId = msg.emoteId;
        this.broadcast({
          type: "EMOTE_BROADCAST",
          senderId: m.id,
          slot: m.slot,
          emoteId,
        });
        return;
      }

      case "SELECT_WEAPON": {
        if (session.role === "spectator") {
          this.send(ws, { type: "ERROR", code: "INVALID_ACTION", message: "Spectators are read-only" });
          return;
        }
        const m = this.members.get(session.id);
        if (!m) return;
        if (this.match && (this.match.phase === "ACTIVE" || this.match.phase === "COUNTDOWN")) {
          return;
        }
        m.weapon = msg.weapon;
        m.lastSeenMs = nowMs;
        if (this.match) {
          this.match = applyWeaponSwap(this.match, m.id, msg.weapon);
          this.broadcast(this.buildSnapshot(nowMs));
        }
        this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
        return;
      }

      case "SET_READY": {
        if (session.role === "spectator") {
          this.send(ws, { type: "ERROR", code: "INVALID_ACTION", message: "Spectators are read-only" });
          return;
        }
        const m = this.members.get(session.id);
        if (!m) return;
        m.ready = msg.ready;
        m.lastSeenMs = nowMs;

        if (this.match && this.match.phase === "ROUND_END" && msg.ready) {
          this.match.betweenRoundReady[m.slot] = true;
          if (this.match.betweenRoundReady[0] && this.match.betweenRoundReady[1]) {
            this.match = resetForNextRound(this.match, this.match.roundNumber + 1, false);
            for (const p of this.members.values()) p.ready = false;
            this.clearAllPending();
            this.broadcast({
              type: "ROUND_START",
              roundNumber: this.match.roundNumber,
              countdownMs: this.match.phaseTimerMs,
            });
            this.broadcast(this.buildSnapshot(nowMs));
            return;
          }
          this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
          this.broadcast(this.buildSnapshot(nowMs));
          return;
        }

        this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
        if ((!this.match || this.match.phase === "LOBBY") && this.members.size === 2) {
          const list = Array.from(this.members.values()).sort((a, b) => a.slot - b.slot);
          const [p0, p1] = list;
          if (p0 && p1 && p0.ready && p1.ready && p0.connected && p1.connected) {
            this.match = startMatch(
              createMatchState(p0.id, p0.weapon, p1.id, p1.weapon, p0.classId, p1.classId),
            );
            p0.ready = false;
            p1.ready = false;
            this.clearAllPending();
            this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
            this.broadcast({
              type: "ROUND_START",
              roundNumber: this.match.roundNumber,
              countdownMs: this.match.phaseTimerMs,
            });
            this.broadcast(this.buildSnapshot(nowMs));
            this.startTickLoop();
          }
        }
        return;
      }

      case "REMATCH_REQUEST": {
        if (session.role === "spectator") {
          this.send(ws, { type: "ERROR", code: "INVALID_ACTION", message: "Spectators are read-only" });
          return;
        }
        const m = this.members.get(session.id);
        if (!m || !this.match || this.match.phase !== "MATCH_END") return;
        m.rematchRequested = true;
        m.ready = true;
        const list = Array.from(this.members.values()).sort((a, b) => a.slot - b.slot);
        if (list.length === 2 && list.every((p) => p.rematchRequested && p.connected)) {
          const [p0, p1] = list;
          p0!.rematchRequested = false;
          p1!.rematchRequested = false;
          p0!.ready = false;
          p1!.ready = false;
          this.clearAllPending();
          this.match = startMatch(
            createMatchState(p0!.id, p0!.weapon, p1!.id, p1!.weapon, p0!.classId, p1!.classId),
          );
          this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
          this.broadcast({
            type: "ROUND_START",
            roundNumber: this.match.roundNumber,
            countdownMs: this.match.phaseTimerMs,
          });
          this.broadcast(this.buildSnapshot(nowMs));
          this.startTickLoop();
        } else {
          this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
        }
        return;
      }

      case "LEAVE_ROOM":
        this.handleClose(session);
        try {
          ws.close(1000, "Left room");
        } catch {
          // Ignore
        }
        return;
    }
  }

  private handleClose(session: Session): void {
    if (!session.id) return;
    if (session.role === "spectator") {
      if (this.spectators.delete(session.id)) {
        this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
      }
      session.id = "";
      return;
    }

    const m = this.members.get(session.id);
    if (!m) return;
    m.connected = false;
    m.ws = null;
    m.disconnectedAtMs = Date.now();
    m.lastInput = createNeutralInput(m.lastInput.seq);
    this.clearPending(m);
    this.broadcast({
      type: "PLAYER_DISCONNECTED",
      playerId: m.id,
      graceMs: DISCONNECT_GRACE_MS,
    });
    this.broadcast({ type: "ROOM_STATE", room: this.buildRoomState() });
    session.id = "";
  }

  private startTickLoop(): void {
    if (this.tickTimer) return;
    this.lastTickAtMs = Date.now();
    this.accumulatorMs = 0;
    this.tickTimer = setInterval(() => {
      const now = Date.now();
      this.accumulatorMs += Math.max(0, now - this.lastTickAtMs);
      this.lastTickAtMs = now;
      let steps = 0;
      while (this.accumulatorMs >= FIXED_DT_MS && steps < 5) {
        this.accumulatorMs -= FIXED_DT_MS;
        steps += 1;
        this.stepOnce(now);
      }
      if (this.match && this.match.phase === "MATCH_END") {
        this.stopTickLoop();
      }
    }, Math.max(10, Math.floor(FIXED_DT_MS * 0.5)));
  }

  private stopTickLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.accumulatorMs = 0;
  }

  private stepOnce(nowMs: number): void {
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

    for (const m of this.members.values()) {
      this.clearPending(m);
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
      });
    } else if (prevPhase === "ROUND_END" && this.match.phase === "COUNTDOWN") {
      this.broadcast({
        type: "ROUND_START",
        roundNumber: this.match.roundNumber,
        countdownMs: this.match.phaseTimerMs,
      });
    } else if (prevPhase !== "MATCH_END" && this.match.phase === "MATCH_END") {
      const winner = this.match.matchWinnerId ?? null;
      this.broadcast({
        type: "MATCH_END",
        winnerId: winner,
        score: [this.match.fighters[0].roundsWon, this.match.fighters[1].roundsWon],
      });
    }

    this.broadcast(this.buildSnapshot(nowMs));
  }
}
