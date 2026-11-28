import http from "node:http";
import next from "next";
import { logger } from "./src/lib/logger";
import { attachWebSocketGateway } from "./src/server/wsGateway";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

async function main() {
  await app.prepare();

  const server = http.createServer((req, res) => {
    void handle(req, res);
  });

  attachWebSocketGateway(server);

  server.listen(port, hostname, () => {
    logger.info("server_listening", {
      url: `http://localhost:${port}`,
      wsAgent: `ws://localhost:${port}/ws/agent`,
      wsStt: `ws://localhost:${port}/ws/stt`,
      mode: dev ? "development" : "production",
    });
  });
}

main().catch((err) => {
  logger.error("server_startup_failed", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
