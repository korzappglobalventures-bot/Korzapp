// Structured logging with a correlation id per docs/PHASES.md M0 ("Observability: structured logs
// with correlation id"). Child loggers are created per request/job via .child({ requestId }).
import pino from "pino";
import { loadConfig } from "./config.js";

export const logger = pino({
  level: loadConfig().LOG_LEVEL,
  base: { service: "korza-worker" },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export type Logger = typeof logger;
