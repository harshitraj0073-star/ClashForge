import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  ClientMessageSchema,
  MAX_WS_PAYLOAD_BYTES,
} from "@clashforge/shared";
import type { ErrorCode, ServerMessage } from "@clashforge/shared";
import { WebSocket, WebSocketServer } from "ws";
import { handleHealthRequest } from "../http/health.js";
import { RoomManager } from "../rooms/RoomManager.js";
import { SlidingWindowRateLimiter } from "../validation/rateLimit.js";

interface SocketSession {
  ws: WebSocket;
  ip: string;
  roomCode: string | null;
  playerId: string | null;
  role: "player" | "spectator" | null;
}

export interface ClashforgeServerOptions {
  port?: number;
  host?: string;
  allowedOrigins?: string[];
  creationLimitPerMin?: number;
  sweepIntervalMs?: number;
}

export interface ClashforgeServerHandle {
  httpServer: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  port: number;
  close: () => Promise<void>;
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function sendError(ws: WebSocket, code: ErrorCode, message: string): void {
  sendJson(ws, { type: "ERROR", code, message });
}

function extractClientIp(req: http.IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return req.socket.remoteAddress || "unknown";
}

export async function startClashforgeServer(
  options: ClashforgeServerOptions = {},
): Promise<ClashforgeServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4000;
  const playerSockets = new Map<string, SocketSession>();
  const joinRateLimiter = new SlidingWindowRateLimiter(30, 60_000);

  const roomManager = new RoomManager(
    (playerId, message) => {
      const session = playerSockets.get(playerId);
      if (session) {
        sendJson(session.ws, message);
      }
    },
    {
      creationLimitPerMin: options.creationLimitPerMin,
      sweepIntervalMs: options.sweepIntervalMs,
    },
  );

  const httpServer = http.createServer((req, res) => {
    // Allow CORS for local dev health checks.
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (handleHealthRequest(req, res, () => roomManager.activeRoomCount)) {
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "Not Found" }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  wss.on("connection", (ws, req) => {
    const origin = req.headers.origin;
    if (
      options.allowedOrigins &&
      options.allowedOrigins.length > 0 &&
      origin &&
      !options.allowedOrigins.includes("*") &&
      !options.allowedOrigins.includes(origin)
    ) {
      sendError(ws, "INVALID_ACTION", "Origin not allowed");
      ws.close(1008, "Origin not allowed");
      return;
    }

    const session: SocketSession = {
      ws,
      ip: extractClientIp(req),
      roomCode: null,
      playerId: null,
      role: null,
    };
    const inputRateLimiter = new SlidingWindowRateLimiter(90, 1_000);
    const emoteRateLimiter = new SlidingWindowRateLimiter(1, 1_200);

    const detachFromCurrentRoom = (gracefulLeave: boolean): void => {
      if (!session.roomCode || !session.playerId) return;
      const room = roomManager.getRoom(session.roomCode);
      const pid = session.playerId;
      const role = session.role;
      // A newer socket already owns this player: the stale one must not touch the room.
      const owner = playerSockets.get(pid)?.ws;
      if (owner && owner !== ws) {
        session.roomCode = session.playerId = session.role = null;
        return;
      }
      playerSockets.delete(pid);
      if (room) {
        if (role === "spectator") {
          room.removeSpectator(pid);
        } else if (gracefulLeave) {
          room.removePlayer(pid);
        } else {
          room.markDisconnected(pid);
        }
      }
      session.roomCode = null;
      session.playerId = null;
      session.role = null;
    };

    ws.on("message", (rawData) => {
      const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
      if (Buffer.byteLength(text, "utf8") > MAX_WS_PAYLOAD_BYTES) {
        sendError(ws, "PAYLOAD_TOO_LARGE", "Payload exceeds maximum size");
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(text);
      } catch {
        sendError(ws, "INVALID_MESSAGE", "Malformed JSON payload");
        return;
      }

      const result = ClientMessageSchema.safeParse(parsedJson);
      if (!result.success) {
        sendError(ws, "INVALID_MESSAGE", "Message failed schema validation");
        return;
      }

      const msg = result.data;
      switch (msg.type) {
        case "PING": {
          sendJson(ws, {
            type: "PONG",
            clientTimeMs: msg.clientTimeMs,
            serverTimeMs: Date.now(),
          });
          break;
        }
        case "CREATE_ROOM": {
          if (session.roomCode) {
            detachFromCurrentRoom(true);
          }
          const created = roomManager.createRoom(session.ip, msg.weapon ?? "sword_shield", Date.now(), msg.classId);
          if ("error" in created) {
            sendError(ws, "RATE_LIMITED", "Too many rooms created recently");
            return;
          }
          session.roomCode = created.room.code;
          session.playerId = created.playerId;
          session.role = "player";
          playerSockets.set(created.playerId, session);
          sendJson(ws, {
            type: "ROOM_CREATED",
            roomCode: created.room.code,
            playerId: created.playerId,
            slot: 0,
            reconnectToken: created.reconnectToken,
            room: created.room.getSnapshotInfo(),
          });
          break;
        }
        case "JOIN_ROOM": {
          if (!joinRateLimiter.allow(session.ip)) {
            sendError(ws, "RATE_LIMITED", "Too many room join attempts recently");
            return;
          }
          if (session.roomCode) {
            detachFromCurrentRoom(true);
          }
          const joined = roomManager.joinRoom(
            msg.roomCode,
            msg.weapon ?? "great_sword",
            msg.reconnectToken,
            Date.now(),
            msg.classId,
          );
          if ("error" in joined) {
            sendError(
              ws,
              joined.error,
              joined.error === "ROOM_FULL"
                ? "Room already has 2 players"
                : joined.error === "RECONNECT_FAILED"
                  ? "Could not reconnect to room"
                  : "Room not found",
            );
            return;
          }
          session.roomCode = joined.room.code;
          session.playerId = joined.member.id;
          session.role = "player";
          playerSockets.set(joined.member.id, session);
          sendJson(ws, {
            type: "ROOM_JOINED",
            roomCode: joined.room.code,
            playerId: joined.member.id,
            slot: joined.member.slot,
            reconnectToken: joined.member.reconnectToken,
            reconnected: joined.reconnected,
            room: joined.room.getSnapshotInfo(),
          });
          joined.room.broadcastRoomState();
          break;
        }
        case "SPECTATE_ROOM": {
          if (!joinRateLimiter.allow(session.ip)) {
            sendError(ws, "RATE_LIMITED", "Too many room join attempts recently");
            return;
          }
          if (session.roomCode) {
            detachFromCurrentRoom(true);
          }
          const spectated = roomManager.spectateRoom(msg.roomCode);
          if ("error" in spectated) {
            sendError(
              ws,
              spectated.error,
              spectated.error === "ROOM_FULL"
                ? "Spectator limit reached"
                : "Room not found",
            );
            return;
          }
          session.roomCode = spectated.room.code;
          session.playerId = spectated.spectatorId;
          session.role = "spectator";
          playerSockets.set(spectated.spectatorId, session);
          sendJson(ws, {
            type: "SPECTATOR_JOINED",
            roomCode: spectated.room.code,
            room: spectated.room.getSnapshotInfo(),
            spectatorCount: spectated.spectatorCount,
          });
          if (spectated.room.match) {
            sendJson(ws, spectated.room.buildSnapshot());
          }
          break;
        }
        case "SELECT_WEAPON": {
          if (!session.roomCode || !session.playerId) {
            sendError(ws, "NOT_IN_ROOM", "Join a room first");
            return;
          }
          if (session.role === "spectator") {
            sendError(ws, "INVALID_ACTION", "Spectators cannot select weapons");
            return;
          }
          const room = roomManager.getRoom(session.roomCode);
          if (!room) {
            sendError(ws, "ROOM_NOT_FOUND", "Room expired");
            return;
          }
          const ok = room.selectWeapon(session.playerId, msg.weapon);
          if (!ok) {
            sendError(ws, "INVALID_ACTION", "Cannot swap weapons mid-round");
          }
          break;
        }
        case "SET_READY": {
          if (!session.roomCode || !session.playerId) {
            sendError(ws, "NOT_IN_ROOM", "Join a room first");
            return;
          }
          if (session.role === "spectator") {
            sendError(ws, "INVALID_ACTION", "Spectators cannot ready up");
            return;
          }
          roomManager.getRoom(session.roomCode)?.setReady(session.playerId, msg.ready);
          break;
        }
        case "INPUT": {
          if (!session.roomCode || !session.playerId || session.role === "spectator") {
            return;
          }
          if (!inputRateLimiter.allow("input")) {
            return;
          }
          roomManager.getRoom(session.roomCode)?.submitInput(session.playerId, msg.input);
          break;
        }
        case "EMOTE": {
          if (!session.roomCode || !session.playerId || session.role === "spectator") {
            return;
          }
          if (!emoteRateLimiter.allow("emote")) {
            return;
          }
          roomManager.getRoom(session.roomCode)?.broadcastEmote(session.playerId, msg.emoteId);
          break;
        }
        case "REMATCH_REQUEST": {
          if (!session.roomCode || !session.playerId) {
            sendError(ws, "NOT_IN_ROOM", "Join a room first");
            return;
          }
          if (session.role === "spectator") {
            sendError(ws, "INVALID_ACTION", "Spectators cannot request rematch");
            return;
          }
          roomManager.getRoom(session.roomCode)?.requestRematch(session.playerId);
          break;
        }
        case "LEAVE_ROOM": {
          detachFromCurrentRoom(true);
          break;
        }
      }
    });

    ws.on("close", () => {
      detachFromCurrentRoom(false);
    });

    ws.on("error", () => {
      // Prevent unhandled socket errors from crashing the process.
      detachFromCurrentRoom(false);
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const actualPort = addr.port;

  return {
    httpServer,
    wss,
    roomManager,
    port: actualPort,
    close: async () => {
      roomManager.dispose();
      await new Promise<void>((resolve) => {
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          httpServer.close(() => resolve());
        });
      });
    },
  };
}
