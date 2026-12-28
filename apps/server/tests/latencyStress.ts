import { WebSocket } from "ws";
import {
  FIXED_DT_MS,
  ServerMessageSchema,
  createNeutralInput,
} from "@clashforge/shared";
import type { ClientMessage, ServerMessage } from "@clashforge/shared";
import { startClashforgeServer } from "../src/networking/wsServer.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function runJitterScenario(jitterMs: number): Promise<{
  jitterMs: number;
  snapshotsReceived: number;
  combatEvents: number;
  monotonicTicks: boolean;
}> {
  const server = await startClashforgeServer({
    port: 0,
    host: "127.0.0.1",
    allowedOrigins: ["*"],
  });
  const url = `ws://127.0.0.1:${server.port}`;

  const c1 = new WebSocket(url);
  const c2 = new WebSocket(url);
  await Promise.all([
    new Promise<void>((r) => c1.once("open", () => r())),
    new Promise<void>((r) => c2.once("open", () => r())),
  ]);

  let roomCode = "";
  let p1Ticks: number[] = [];
  let p2Ticks: number[] = [];
  let combatEvents = 0;

  const sendDelayed = (ws: WebSocket, msg: ClientMessage) => {
    const delay = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
    setTimeout(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    }, delay);
  };

  c1.on("message", (raw) => {
    const msg = ServerMessageSchema.parse(JSON.parse(raw.toString("utf8"))) as ServerMessage;
    if (msg.type === "ROOM_CREATED") {
      roomCode = msg.roomCode;
      sendDelayed(c2, { type: "JOIN_ROOM", roomCode, weapon: "great_sword" });
    } else if (msg.type === "SNAPSHOT") {
      p1Ticks.push(msg.tick);
    } else if (msg.type === "COMBAT_EVENT") {
      combatEvents += 1;
    }
  });

  c2.on("message", (raw) => {
    const msg = ServerMessageSchema.parse(JSON.parse(raw.toString("utf8"))) as ServerMessage;
    if (msg.type === "ROOM_JOINED") {
      sendDelayed(c1, { type: "SET_READY", ready: true });
      sendDelayed(c2, { type: "SET_READY", ready: true });
    } else if (msg.type === "SNAPSHOT") {
      p2Ticks.push(msg.tick);
    }
  });

  c1.send(JSON.stringify({ type: "CREATE_ROOM", weapon: "sword_shield" }));

  // Send 2.5 seconds of simulated combat inputs with jitter
  await sleep(600);
  for (let i = 1; i <= 90; i++) {
    sendDelayed(c1, {
      type: "INPUT",
      input: {
        ...createNeutralInput(i),
        moveX: 1,
        attackLight: i % 14 === 0,
      },
    });
    sendDelayed(c2, {
      type: "INPUT",
      input: {
        ...createNeutralInput(i),
        moveX: -1,
        blockHeld: i % 18 < 6,
      },
    });
    await sleep(FIXED_DT_MS);
  }

  await sleep(jitterMs + 200);
  c1.close();
  c2.close();
  await server.close();

  const checkMonotonic = (arr: number[]) =>
    arr.every((v, idx) => idx === 0 || v >= (arr[idx - 1] ?? 0));

  return {
    jitterMs,
    snapshotsReceived: p1Ticks.length + p2Ticks.length,
    combatEvents,
    monotonicTicks: checkMonotonic(p1Ticks) && checkMonotonic(p2Ticks),
  };
}

async function main(): Promise<void> {
  const results = [];
  for (const jitter of [50, 100, 150]) {
    const res = await runJitterScenario(jitter);
    console.log(JSON.stringify(res));
    if (!res.monotonicTicks || res.snapshotsReceived === 0) {
      throw new Error(`Latency scenario failed at ${jitter}ms jitter`);
    }
    results.push(res);
  }
  console.log("[latency-stress] ALL SCENARIOS PASSED", results.length);
}

void main();
