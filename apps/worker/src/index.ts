import { generateRoomCode, normalizeRoomCode } from "@clashforge/shared";
export { DuelRoomDO } from "./DuelRoomDO";

export interface Env {
  DUEL_ROOM: DurableObjectNamespace;
  ALLOWED_ORIGINS?: string;
}

function isOriginAllowed(origin: string | null, allowedEnv?: string): boolean {
  if (!origin) return true; // Non-browser clients / health checks
  const list = (allowedEnv ?? "http://127.0.0.1:3000,http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.includes(origin);
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response(
        JSON.stringify({ ok: true, runtime: "cloudflare-do" }),
        {
          headers: {
            "content-type": "application/json",
            "access-control-allow-origin": "*",
          },
        },
      );
    }

    const upgrade = request.headers.get("Upgrade");
    if (!upgrade || upgrade.toLowerCase() !== "websocket") {
      return new Response("ClashForge WebSocket Worker (upgrade required)", { status: 426 });
    }

    const origin = request.headers.get("Origin");
    if (!isOriginAllowed(origin, env.ALLOWED_ORIGINS)) {
      return new Response("Forbidden origin", { status: 403 });
    }

    const rawRoom = url.searchParams.get("room");
    const roomCode = rawRoom ? normalizeRoomCode(rawRoom) : generateRoomCode();
    const id = env.DUEL_ROOM.idFromName(roomCode);
    const stub = env.DUEL_ROOM.get(id);

    const forwardUrl = new URL(request.url);
    forwardUrl.searchParams.set("room", roomCode);
    return stub.fetch(new Request(forwardUrl.toString(), request));
  },
};

export default worker;
