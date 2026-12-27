import { startClashforgeServer } from "./networking/wsServer.js";

const port = Number(process.env.PORT ?? "4000");
const host = process.env.HOST ?? "127.0.0.1";
const allowedOriginsEnv = process.env.ALLOWED_ORIGINS;
const allowedOrigins = allowedOriginsEnv
  ? allowedOriginsEnv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : ["http://127.0.0.1:3000", "http://localhost:3000"];

async function main(): Promise<void> {
  const handle = await startClashforgeServer({
    port,
    host,
    allowedOrigins,
  });

  console.log(
    `[clashforge-server] listening on http://${host}:${handle.port} (ws://${host}:${handle.port})`,
  );

  const shutdown = async () => {
    console.log("[clashforge-server] shutting down...");
    await handle.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
