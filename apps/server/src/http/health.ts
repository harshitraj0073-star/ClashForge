import type { IncomingMessage, ServerResponse } from "node:http";
import { SERVER_TICK_RATE } from "@clashforge/shared";

export function handleHealthRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getActiveRooms: () => number,
): boolean {
  const url = req.url?.split("?")[0] ?? "/";
  if (req.method === "GET" && url === "/health") {
    const body = JSON.stringify({
      ok: true,
      service: "clashforge-server",
      activeRooms: getActiveRooms(),
      tickRate: SERVER_TICK_RATE,
      timestampMs: Date.now(),
    });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(body);
    return true;
  }
  return false;
}
