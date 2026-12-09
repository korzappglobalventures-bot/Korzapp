// Liveness/readiness endpoint per docs/PHASES.md M0 ("Worker skeleton: ... health endpoint").
// Deliberately plain node:http -- no web framework needed for one endpoint.
import { createServer } from "node:http";
import { getPool } from "./db.js";
import { logger } from "./logger.js";
import { loadConfig } from "./config.js";

export function startHealthServer() {
  const cfg = loadConfig();
  const server = createServer((req, res) => {
    if (req.url === "/health/live") {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.url === "/health/ready") {
      getPool()
        .query("select 1")
        .then(() => {
          res
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ status: "ok" }));
        })
        .catch((err) => {
          logger.error({ err }, "readiness check failed");
          res
            .writeHead(503, { "content-type": "application/json" })
            .end(JSON.stringify({ status: "unavailable" }));
        });
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(cfg.HEALTH_PORT, () =>
    logger.info({ port: cfg.HEALTH_PORT }, "health server listening"),
  );
  return server;
}
