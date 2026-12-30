import { FIXED_DT_MS, ServerMessageSchema } from "@clashforge/shared";
import type {
  CharacterClassId,
  ClientMessage,
  EmoteId,
  FighterState,
  PlayerInput,
  RoomStateSnapshot,
  ServerMessage,
  WeaponId,
} from "@clashforge/shared";
import { ClientPredictor } from "./prediction";
import type { PredictedPose } from "./prediction";

export interface SnapshotBufferEntry {
  receivedAtMs: number;
  serverTimeMs: number;
  tick: number;
  fighters: [FighterState, FighterState];
}

export interface WsClientCallbacks {
  onStatus: (status: "connecting" | "connected" | "disconnected") => void;
  onRoomCreated: (msg: Extract<ServerMessage, { type: "ROOM_CREATED" }>) => void;
  onRoomJoined: (msg: Extract<ServerMessage, { type: "ROOM_JOINED" }>) => void;
  onRoomState: (room: RoomStateSnapshot) => void;
  onSnapshot: (msg: Extract<ServerMessage, { type: "SNAPSHOT" }>) => void;
  onCombatEvent: (msg: Extract<ServerMessage, { type: "COMBAT_EVENT" }>) => void;
  onRoundStart: (msg: Extract<ServerMessage, { type: "ROUND_START" }>) => void;
  onRoundEnd: (msg: Extract<ServerMessage, { type: "ROUND_END" }>) => void;
  onMatchEnd: (msg: Extract<ServerMessage, { type: "MATCH_END" }>) => void;
  onLatency: (rttMs: number) => void;
  onError: (code: string, message: string) => void;
  onOpponentConnection: (connected: boolean) => void;
  onEmote?: (msg: Extract<ServerMessage, { type: "EMOTE_BROADCAST" }>) => void;
  onSpectatorJoined?: (msg: Extract<ServerMessage, { type: "SPECTATOR_JOINED" }>) => void;
}

export function getDefaultWsUrl(): string {
  if (typeof window !== "undefined") {
    const envUrl = process.env.NEXT_PUBLIC_WS_URL;
    if (envUrl) return envUrl;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.hostname}:4000`;
  }
  return "ws://127.0.0.1:4000";
}

function tokenKey(roomCode: string): string {
  return `clashforge_reconnect_${roomCode.toUpperCase()}`;
}

export class ClashforgeWsClient {
  private static readonly MAX_RECONNECT_ATTEMPTS = 3;
  private static readonly RECONNECT_DELAYS_MS = [1000, 2000, 4000] as const;

  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly callbacks: WsClientCallbacks;
  private readonly url: string;
  public readonly snapshotBuffer: SnapshotBufferEntry[] = [];
  private readonly predictor = new ClientPredictor();
  private localSlot: 0 | 1 = 0;
  private connectionStatus: "connecting" | "connected" | "disconnected" = "disconnected";
  private reconnectAttempt = 0;
  private pingMs = 0;
  private activeRoomCode: string | null = null;
  private activeWeapon: WeaponId = "sword_shield";
  private activeClass: CharacterClassId = "vanguard";
  private spectateMode = false;
  private intentionalDisconnect = false;

  constructor(callbacks: WsClientCallbacks, url = getDefaultWsUrl()) {
    this.callbacks = callbacks;
    this.url = url;
  }

  public setLocalSlot(slot: 0 | 1): void {
    this.localSlot = slot;
  }

  public getLocalSlot(): 0 | 1 {
    return this.localSlot;
  }

  public getConnectionStatus(): "connecting" | "connected" | "disconnected" {
    return this.connectionStatus;
  }

  public getReconnectAttempt(): number {
    return this.reconnectAttempt;
  }

  public getPingMs(): number {
    return this.pingMs;
  }

  public getLocalPredictedPose(): PredictedPose | null {
    return this.predictor.getPredictedPose();
  }

  public getRemoteInterpolatedPose(): FighterState | null {
    const remoteSlot: 0 | 1 = this.localSlot === 0 ? 1 : 0;
    return sampleInterpolatedFighter(this.snapshotBuffer, remoteSlot);
  }

  public recordAndStepPrediction(
    input: PlayerInput,
    dtMs = FIXED_DT_MS,
  ): PredictedPose | null {
    const remote = this.getRemoteInterpolatedPose();
    return this.predictor.recordAndStep(
      input,
      dtMs,
      remote ? { x: remote.x, z: remote.z, facing: remote.facing } : null,
    );
  }

  public connect(onOpen?: () => void): void {
    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.closeSocketOnly();
    this.connectionStatus = "connecting";
    this.callbacks.onStatus("connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.connectionStatus = "connected";
      this.reconnectAttempt = 0;
      this.callbacks.onStatus("connected");
      this.startPing();
      onOpen?.();
    };

    ws.onmessage = (event) => {
      try {
        const raw = JSON.parse(String(event.data));
        const parsed = ServerMessageSchema.safeParse(raw);
        if (!parsed.success) return;
        this.handleMessage(parsed.data);
      } catch {
        // Ignore malformed server frames defensively.
      }
    };

    ws.onclose = () => {
      this.stopPing();
      this.ws = null;
      this.connectionStatus = "disconnected";
      this.callbacks.onStatus("disconnected");

      if (
        !this.intentionalDisconnect &&
        this.activeRoomCode &&
        this.reconnectAttempt < ClashforgeWsClient.MAX_RECONNECT_ATTEMPTS
      ) {
        const delayMs =
          ClashforgeWsClient.RECONNECT_DELAYS_MS[this.reconnectAttempt] ?? 4000;
        const code = this.activeRoomCode;
        const weapon = this.activeWeapon;
        this.reconnectAttempt += 1;
        this.clearReconnectTimer();
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.intentionalDisconnect && this.activeRoomCode === code) {
            this.connect(() => {
              if (this.spectateMode) {
                this.spectateRoom(code);
              } else {
                this.joinRoom(code, weapon);
              }
            });
          }
        }, delayMs);
      } else {
        this.reconnectAttempt += 1;
      }
    };

    ws.onerror = () => {
      this.callbacks.onError("CONNECTION_ERROR", "WebSocket connection failed");
    };
  }

  public disconnect(): void {
    this.intentionalDisconnect = true;
    this.clearReconnectTimer();
    this.stopPing();
    this.closeSocketOnly();
    this.snapshotBuffer.length = 0;
    this.predictor.reset();
    this.connectionStatus = "disconnected";
  }

  private closeSocketOnly(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public createRoom(weapon: WeaponId, classId: CharacterClassId = this.activeClass): void {
    this.spectateMode = false;
    this.activeWeapon = weapon;
    this.activeClass = classId;
    this.send({ type: "CREATE_ROOM", weapon, classId });
  }

  public joinRoom(roomCode: string, weapon: WeaponId, classId: CharacterClassId = this.activeClass): void {
    this.spectateMode = false;
    this.activeClass = classId;
    this.activeRoomCode = roomCode.toUpperCase();
    this.activeWeapon = weapon;
    let reconnectToken: string | undefined;
    if (typeof window !== "undefined") {
      reconnectToken = window.sessionStorage.getItem(tokenKey(roomCode)) ?? undefined;
    }
    this.send({ type: "JOIN_ROOM", roomCode, weapon, classId, reconnectToken });
  }

  public spectateRoom(roomCode: string): void {
    this.spectateMode = true;
    this.activeRoomCode = roomCode.toUpperCase();
    this.send({ type: "SPECTATE_ROOM", roomCode: this.activeRoomCode });
  }

  public selectWeapon(weapon: WeaponId): void {
    this.activeWeapon = weapon;
    this.send({ type: "SELECT_WEAPON", weapon });
  }

  public setReady(ready: boolean): void {
    this.send({ type: "SET_READY", ready });
  }

  public sendInput(input: PlayerInput): void {
    this.send({ type: "INPUT", input });
  }

  public sendEmote(emoteId: EmoteId): void {
    this.send({ type: "EMOTE", emoteId });
  }

  public requestRematch(): void {
    this.send({ type: "REMATCH_REQUEST" });
  }

  public leaveRoom(): void {
    this.intentionalDisconnect = true;
    this.activeRoomCode = null;
    this.clearReconnectTimer();
    this.send({ type: "LEAVE_ROOM" });
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "ROOM_CREATED":
        this.activeRoomCode = msg.roomCode.toUpperCase();
        if (typeof window !== "undefined") {
          window.sessionStorage.setItem(tokenKey(msg.roomCode), msg.reconnectToken);
        }
        this.callbacks.onRoomCreated(msg);
        break;
      case "ROOM_JOINED":
        this.localSlot = msg.slot;
        this.activeRoomCode = msg.roomCode.toUpperCase();
        if (msg.reconnected) {
          this.snapshotBuffer.length = 0;
          this.predictor.reset();
        }
        if (typeof window !== "undefined") {
          window.sessionStorage.setItem(tokenKey(msg.roomCode), msg.reconnectToken);
        }
        this.callbacks.onRoomJoined(msg);
        break;
      case "SPECTATOR_JOINED":
        this.spectateMode = true;
        this.activeRoomCode = msg.roomCode.toUpperCase();
        this.callbacks.onSpectatorJoined?.(msg);
        break;
      case "ROOM_STATE":
        this.callbacks.onRoomState(msg.room);
        break;
      case "SNAPSHOT": {
        this.snapshotBuffer.push({
          receivedAtMs: performance.now(),
          serverTimeMs: msg.serverTimeMs,
          tick: msg.tick,
          fighters: msg.fighters,
        });
        if (this.snapshotBuffer.length > 20) {
          this.snapshotBuffer.shift();
        }
        if (!this.spectateMode) {
          const localFighter = msg.fighters[this.localSlot];
          const remoteFighter = msg.fighters[this.localSlot === 0 ? 1 : 0];
          this.predictor.reconcile(
            localFighter,
            remoteFighter
              ? { x: remoteFighter.x, z: remoteFighter.z, facing: remoteFighter.facing }
              : null,
          );
        }
        this.callbacks.onSnapshot(msg);
        break;
      }
      case "COMBAT_EVENT":
        this.callbacks.onCombatEvent(msg);
        break;
      case "ROUND_START":
        this.predictor.reset();
        this.callbacks.onRoundStart(msg);
        break;
      case "ROUND_END":
        this.callbacks.onRoundEnd(msg);
        break;
      case "MATCH_END":
        this.callbacks.onMatchEnd(msg);
        break;
      case "PLAYER_DISCONNECTED":
        this.callbacks.onOpponentConnection(false);
        break;
      case "PLAYER_RECONNECTED":
        this.callbacks.onOpponentConnection(true);
        break;
      case "PONG": {
        const rtt = Math.max(0, Math.round(performance.now() - msg.clientTimeMs));
        this.pingMs = rtt;
        this.callbacks.onLatency(rtt);
        break;
      }
      case "EMOTE_BROADCAST":
        this.callbacks.onEmote?.(msg);
        break;
      case "ERROR":
        this.callbacks.onError(msg.code, msg.message);
        break;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: "PING", clientTimeMs: performance.now() });
    }, 2000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

/**
 * Returns interpolated XZ + facing pose for a remote fighter ~70ms behind arrival time
 * to keep 60+ FPS visuals silky smooth over 30 Hz snapshots.
 */
export function sampleInterpolatedFighter(
  buffer: SnapshotBufferEntry[],
  slot: 0 | 1,
  renderDelayMs = 70,
): FighterState | null {
  if (buffer.length === 0) return null;
  const targetTime = performance.now() - renderDelayMs;
  const latest = buffer[buffer.length - 1]!;
  if (buffer.length === 1 || targetTime >= latest.receivedAtMs) {
    return latest.fighters[slot];
  }

  for (let i = buffer.length - 2; i >= 0; i--) {
    const a = buffer[i]!;
    const b = buffer[i + 1]!;
    if (targetTime >= a.receivedAtMs && targetTime <= b.receivedAtMs) {
      const span = Math.max(1, b.receivedAtMs - a.receivedAtMs);
      const t = Math.max(0, Math.min(1, (targetTime - a.receivedAtMs) / span));
      const fa = a.fighters[slot];
      const fb = b.fighters[slot];
      return {
        ...fb,
        x: fa.x + (fb.x - fa.x) * t,
        z: fa.z + (fb.z - fa.z) * t,
        facing: fb.facing,
      };
    }
  }
  return buffer[0]!.fighters[slot];
}
