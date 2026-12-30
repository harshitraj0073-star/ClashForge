import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  EMPTY_ROOM_TTL_MS,
  ROOM_IDLE_TTL_MS,
  ServerMessageSchema,
  createNeutralInput,
} from "@clashforge/shared";
import type { ClientMessage, ServerMessage } from "@clashforge/shared";
import { startClashforgeServer } from "../src/networking/wsServer.js";
import type { ClashforgeServerHandle } from "../src/networking/wsServer.js";

class TestWsClient {
  public readonly ws: WebSocket;
  public readonly messages: ServerMessage[] = [];
  private waiters: Array<{
    pred: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (data) => {
      const parsed = ServerMessageSchema.parse(JSON.parse(data.toString("utf8")));
      this.messages.push(parsed);
      const remaining = [];
      for (const w of this.waiters) {
        if (w.pred(parsed)) {
          clearTimeout(w.timer);
          w.resolve(parsed);
        } else {
          remaining.push(w);
        }
      }
      this.waiters = remaining;
    });
  }

  public async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
  }

  public send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  public sendRaw(raw: string): void {
    this.ws.send(raw);
  }

  public waitFor<T extends ServerMessage = ServerMessage>(
    pred: (m: ServerMessage) => boolean,
    timeoutMs = 5000,
    fromStart = false,
  ): Promise<T> {
    if (fromStart) {
      const found = this.messages.find(pred);
      if (found) return Promise.resolve(found as T);
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for message after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiters.push({
        pred,
        resolve: (m) => resolve(m as T),
        reject,
        timer,
      });
    });
  }

  public close(): void {
    this.ws.close();
  }
}

describe("Clashforge raw ws server integration", () => {
  let server: ClashforgeServerHandle;
  let wsUrl: string;
  let httpUrl: string;

  beforeAll(async () => {
    server = await startClashforgeServer({
      port: 0,
      host: "127.0.0.1",
      allowedOrigins: ["*"],
      creationLimitPerMin: 50,
    });
    wsUrl = `ws://127.0.0.1:${server.port}`;
    httpUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    await server.close();
  });

  it("responds 200 JSON on GET /health", async () => {
    const res = await fetch(`${httpUrl}/health`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; tickRate: number };
    expect(json.ok).toBe(true);
    expect(json.tickRate).toBe(30);
  });

  it("creates room, joins 2nd player, rejects 3rd player with ROOM_FULL, and rejects malformed JSON", async () => {
    const c1 = new TestWsClient(wsUrl);
    const c2 = new TestWsClient(wsUrl);
    const c3 = new TestWsClient(wsUrl);
    await Promise.all([c1.open(), c2.open(), c3.open()]);

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;
    expect(created.roomCode).toHaveLength(6);

    const joinedP = c2.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    c2.send({ type: "JOIN_ROOM", roomCode: created.roomCode, weapon: "great_sword" });
    const joined = await joinedP;
    expect(joined.slot).toBe(1);

    const fullErrP = c3.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    c3.send({ type: "JOIN_ROOM", roomCode: created.roomCode });
    const fullErr = await fullErrP;
    expect(fullErr.code).toBe("ROOM_FULL");

    // Malformed JSON and spoofed payload must return ERROR without crashing server.
    const badJsonP = c3.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    c3.sendRaw("{not valid json");
    expect((await badJsonP).code).toBe("INVALID_MESSAGE");

    const spoofP = c3.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    c3.sendRaw(JSON.stringify({ type: "INPUT", damage: 999, input: createNeutralInput(1) }));
    expect((await spoofP).code).toBe("INVALID_MESSAGE");

    c1.close();
    c2.close();
    c3.close();
  });

  it("runs authoritative match countdown, combat ticks, and supports disconnect/reconnect recovery", async () => {
    const c1 = new TestWsClient(wsUrl);
    const c2 = new TestWsClient(wsUrl);
    await Promise.all([c1.open(), c2.open()]);

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;

    const joinedP = c2.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    c2.send({ type: "JOIN_ROOM", roomCode: created.roomCode, weapon: "great_sword" });
    const joined = await joinedP;

    // Both swap/confirm weapons & ready
    const startP1 = c1.waitFor<Extract<ServerMessage, { type: "ROUND_START" }>>(
      (m) => m.type === "ROUND_START",
    );
    c1.send({ type: "SELECT_WEAPON", weapon: "sword_shield" });
    c2.send({ type: "SELECT_WEAPON", weapon: "great_sword" });
    c1.send({ type: "SET_READY", ready: true });
    c2.send({ type: "SET_READY", ready: true });
    const roundStart = await startP1;
    expect(roundStart.roundNumber).toBe(1);

    // Wait for a snapshot tick
    const snap = await c1.waitFor<Extract<ServerMessage, { type: "SNAPSHOT" }>>(
      (m) => m.type === "SNAPSHOT" && m.tick >= 2,
    );
    expect(snap.fighters).toHaveLength(2);

    // Disconnect c2 and verify c1 receives PLAYER_DISCONNECTED
    const dcP = c1.waitFor<Extract<ServerMessage, { type: "PLAYER_DISCONNECTED" }>>(
      (m) => m.type === "PLAYER_DISCONNECTED",
    );
    c2.close();
    const dc = await dcP;
    expect(dc.playerId).toBe(joined.playerId);

    // Reconnect c2 with token
    const c2Re = new TestWsClient(wsUrl);
    await c2Re.open();
    const recP = c2Re.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    const notifyP = c1.waitFor<Extract<ServerMessage, { type: "PLAYER_RECONNECTED" }>>(
      (m) => m.type === "PLAYER_RECONNECTED",
    );
    c2Re.send({
      type: "JOIN_ROOM",
      roomCode: created.roomCode,
      reconnectToken: joined.reconnectToken,
    });
    const rec = await recP;
    expect(rec.reconnected).toBe(true);
    expect(rec.playerId).toBe(joined.playerId);
    expect((await notifyP).playerId).toBe(joined.playerId);

    c1.close();
    c2Re.close();
  });

  it("sweeps idle/abandoned rooms cleanly", () => {
    const created = server.roomManager.createRoom("127.0.0.99", "sword_shield", 1_000);
    expect("room" in created).toBe(true);
    if ("room" in created) {
      const code = created.room.code;
      expect(server.roomManager.getRoom(code)).toBeDefined();
      const removed = server.roomManager.sweep(1_000 + Math.max(EMPTY_ROOM_TTL_MS, ROOM_IDLE_TTL_MS) + 1);
      expect(removed).toBeGreaterThanOrEqual(1);
      expect(server.roomManager.getRoom(code)).toBeUndefined();
    }
  });

  it("latches back-to-back one-shot INPUT packets before the next tick and emits COMBAT_EVENT", async () => {
    const c1 = new TestWsClient(wsUrl);
    const c2 = new TestWsClient(wsUrl);
    await Promise.all([c1.open(), c2.open()]);

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;

    const joinedP = c2.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    c2.send({ type: "JOIN_ROOM", roomCode: created.roomCode, weapon: "great_sword" });
    await joinedP;

    const roundStartP = c1.waitFor<Extract<ServerMessage, { type: "ROUND_START" }>>(
      (m) => m.type === "ROUND_START",
    );
    c1.send({ type: "SET_READY", ready: true });
    c2.send({ type: "SET_READY", ready: true });
    await roundStartP;

    // Force room match straight into ACTIVE so we can test input latching deterministically.
    const room = server.roomManager.getRoom(created.roomCode)!;
    room.stopTickLoop();
    room.match!.phase = "ACTIVE";
    room.match!.phaseTimerMs = 60_000;

    // Submit two back-to-back INPUT packets before stepping a single tick:
    // packet 1 has attackLight: true, packet 2 immediately clears all one-shot flags.
    room.submitInput(created.playerId, { ...createNeutralInput(1), attackLight: true });
    room.submitInput(created.playerId, { ...createNeutralInput(2), attackLight: false });

    const eventP = c1.waitFor<Extract<ServerMessage, { type: "COMBAT_EVENT" }>>(
      (m) => m.type === "COMBAT_EVENT" && m.event.type === "ATTACK_START" && m.event.actorId === created.playerId,
    );
    room.stepOnce(Date.now());
    const ev = await eventP;
    expect(ev.event.type).toBe("ATTACK_START");
    expect(ev.event.attackKind).toBe("light");

    c1.close();
    c2.close();
  });

  it("throttles rapid INPUT floods (>90/s) silently without disconnecting", async () => {
    const c1 = new TestWsClient(wsUrl);
    await c1.open();

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;

    for (let seq = 1; seq <= 105; seq += 1) {
      c1.send({ type: "INPUT", input: createNeutralInput(seq) });
    }

    // Verify socket remains open and responsive after flood
    const pongP = c1.waitFor<Extract<ServerMessage, { type: "PONG" }>>(
      (m) => m.type === "PONG",
    );
    c1.send({ type: "PING", clientTimeMs: 1234 });
    const pong = await pongP;
    expect(pong.clientTimeMs).toBe(1234);

    const room = server.roomManager.getRoom(created.roomCode)!;
    expect(room.getMember(created.playerId)!.lastInput.seq).toBe(90);

    c1.close();
  });

  it("relays valid EMOTE to opponent, throttles rapid spam, and rejects invalid emoteId", async () => {
    const c1 = new TestWsClient(wsUrl);
    const c2 = new TestWsClient(wsUrl);
    await Promise.all([c1.open(), c2.open()]);

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;

    const joinedP = c2.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    c2.send({ type: "JOIN_ROOM", roomCode: created.roomCode, weapon: "great_sword" });
    await joinedP;

    const emoteP = c2.waitFor<Extract<ServerMessage, { type: "EMOTE_BROADCAST" }>>(
      (m) => m.type === "EMOTE_BROADCAST",
    );
    c1.send({ type: "EMOTE", emoteId: 1 });
    const broadcast = await emoteP;
    expect(broadcast.senderId).toBe(created.playerId);
    expect(broadcast.slot).toBe(0);
    expect(broadcast.emoteId).toBe(1);

    // Rapid second emote within 1.2s must be silently throttled
    c1.send({ type: "EMOTE", emoteId: 2 });
    const pongP = c1.waitFor<Extract<ServerMessage, { type: "PONG" }>>(
      (m) => m.type === "PONG",
    );
    c1.send({ type: "PING", clientTimeMs: 5678 });
    await pongP;
    const emotesReceived = c2.messages.filter((m) => m.type === "EMOTE_BROADCAST");
    expect(emotesReceived).toHaveLength(1);

    // Invalid emoteId must be rejected by Zod schema
    const errP = c1.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    c1.sendRaw(JSON.stringify({ type: "EMOTE", emoteId: 99 }));
    expect((await errP).code).toBe("INVALID_MESSAGE");

    c1.close();
    c2.close();
  });

  it("supports live spectators with read-only guards, MAX_SPECTATORS=6 cap, and safe disconnect", async () => {
    const c1 = new TestWsClient(wsUrl);
    const c2 = new TestWsClient(wsUrl);
    await Promise.all([c1.open(), c2.open()]);

    const createdP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_CREATED" }>>(
      (m) => m.type === "ROOM_CREATED",
    );
    c1.send({ type: "CREATE_ROOM", weapon: "sword_shield" });
    const created = await createdP;

    const joinedP = c2.waitFor<Extract<ServerMessage, { type: "ROOM_JOINED" }>>(
      (m) => m.type === "ROOM_JOINED",
    );
    c2.send({ type: "JOIN_ROOM", roomCode: created.roomCode, weapon: "great_sword" });
    await joinedP;

    const startP = c1.waitFor<Extract<ServerMessage, { type: "ROUND_START" }>>(
      (m) => m.type === "ROUND_START",
    );
    c1.send({ type: "SET_READY", ready: true });
    c2.send({ type: "SET_READY", ready: true });
    await startP;

    // Join 6 spectators (MAX_SPECTATORS = 6)
    const spectators: TestWsClient[] = [];
    for (let i = 0; i < 6; i += 1) {
      const s = new TestWsClient(wsUrl);
      await s.open();
      const specJoinedP = s.waitFor<Extract<ServerMessage, { type: "SPECTATOR_JOINED" }>>(
        (m) => m.type === "SPECTATOR_JOINED",
      );
      const snapP = s.waitFor<Extract<ServerMessage, { type: "SNAPSHOT" }>>(
        (m) => m.type === "SNAPSHOT",
      );
      s.send({ type: "SPECTATE_ROOM", roomCode: created.roomCode });
      const specJoined = await specJoinedP;
      expect(specJoined.roomCode).toBe(created.roomCode);
      expect(specJoined.spectatorCount).toBe(i + 1);
      const snap = await snapP;
      expect(snap.fighters).toHaveLength(2);
      spectators.push(s);
    }

    // 7th spectator must be rejected with ROOM_FULL
    const s7 = new TestWsClient(wsUrl);
    await s7.open();
    const capErrP = s7.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    s7.send({ type: "SPECTATE_ROOM", roomCode: created.roomCode });
    expect((await capErrP).code).toBe("ROOM_FULL");
    s7.close();

    // Read-only guards on spectator 0
    const s0 = spectators[0]!;
    s0.send({ type: "INPUT", input: { ...createNeutralInput(1), attackLight: true } });
    s0.send({ type: "EMOTE", emoteId: 1 });

    const readyErrP = s0.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    s0.send({ type: "SET_READY", ready: true });
    expect((await readyErrP).code).toBe("INVALID_ACTION");

    const swapErrP = s0.waitFor<Extract<ServerMessage, { type: "ERROR" }>>(
      (m) => m.type === "ERROR",
    );
    s0.send({ type: "SELECT_WEAPON", weapon: "battle_axe" });
    expect((await swapErrP).code).toBe("INVALID_ACTION");

    // Verify spectator EMOTE was not broadcast to players
    expect(c1.messages.filter((m) => m.type === "EMOTE_BROADCAST")).toHaveLength(0);

    // Disconnect all spectators and verify active match + both players remain untouched
    for (const s of spectators) {
      s.close();
    }
    const roomStateAfterP = c1.waitFor<Extract<ServerMessage, { type: "ROOM_STATE" }>>(
      (m) => m.type === "ROOM_STATE" && (m.room.spectatorCount ?? 0) === 0,
    );
    await roomStateAfterP;

    const room = server.roomManager.getRoom(created.roomCode)!;
    expect(room.playerCount).toBe(2);
    expect(room.connectedCount).toBe(2);
    expect(room.spectatorCount).toBe(0);
    expect(room.match).not.toBeNull();

    c1.close();
    c2.close();
  });
});
