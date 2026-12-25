import "dotenv/config";
import { z } from "zod";
import type { ExecutionMode } from "@of/shared";

const schema = z.object({
  PORT: z.coerce.number().default(8080),
  HOST: z.string().default("127.0.0.1"),
  /** Required to listen beyond this machine; then every call needs it as a Bearer token. */
  API_TOKEN: z.string().optional().default(""),
  /** Browser origins allowed to call the API (comma-separated). */
  WEB_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),
  EXCHANGE: z.enum(["okx", "binance", "bybit"]).default("okx"),
  DEFAULT_SYMBOLS: z.string().default("BTC-USDT-SWAP"),
  /** Symbols the engine always streams and paper-trades, whatever the desk shows. Empty = desk symbol only. */
  TRACKED_SYMBOLS: z.string().optional().default(""),
  EXECUTION_MODE: z.enum(["ANALYSIS_ONLY", "PAPER", "LIVE"]).default("PAPER"),
  FOOTPRINT_INTERVAL_MS: z.coerce.number().default(60_000),
  /** Phase 8: freeze signal/lifecycle/cost fingerprint (default on in PAPER). */
  VALIDATION_LOCK_CONFIG: z
    .string()
    .optional()
    .transform((v) => {
      if (v == null || v === "") return undefined;
      return v === "1" || v.toLowerCase() === "true";
    }),
  /** Phase 8: rotate OF focus across DEFAULT_SYMBOLS (ms). 0 = off. */
  FOCUS_ROTATION_MS: z.coerce.number().default(900_000),
  BINANCE_API_KEY: z.string().optional().default(""),
  BINANCE_API_SECRET: z.string().optional().default(""),
  /** Send LIVE orders to the Binance futures testnet (needs testnet keys). */
  BINANCE_TESTNET: z.string().optional().default(""),
  ENCRYPTION_KEY: z.string().default("dev-only-change-me"),
  /** Phase 10: path to corporate CA bundle (also sets NODE_EXTRA_CA_CERTS). */
  TLS_CA_FILE: z.string().optional().default(""),
  /** Phase 10: disable TLS verify — local MITM only, never default on. */
  TLS_INSECURE: z.string().optional().default(""),
  LOG_LEVEL: z.string().default("info"),
  /** Phase 14: archive top-N L2 book snapshots when "1". */
  DOM_ARCHIVE: z.string().optional().default(""),
  /** Phase 14: value area fraction for session VP (default 0.70; academy 0.68). */
  VALUE_AREA_FRACTION: z.coerce.number().default(0.7),
});

const env = schema.parse(process.env);

const parseSymbols = (list: string): string[] => [
  ...new Set(
    list
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  ),
];

const validationLockConfig =
  env.VALIDATION_LOCK_CONFIG ?? env.EXECUTION_MODE === "PAPER";

export const config = {
  port: env.PORT,
  host: env.HOST,
  apiToken: env.API_TOKEN.trim(),
  webOrigins: env.WEB_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  exchange: env.EXCHANGE,
  symbols: parseSymbols(env.DEFAULT_SYMBOLS),
  trackedSymbols: parseSymbols(env.TRACKED_SYMBOLS),
  executionMode: env.EXECUTION_MODE as ExecutionMode,
  footprintIntervalMs: env.FOOTPRINT_INTERVAL_MS,
  validationLockConfig,
  focusRotationMs: env.FOCUS_ROTATION_MS,
  binanceApiKey: env.BINANCE_API_KEY,
  binanceApiSecret: env.BINANCE_API_SECRET,
  binanceTestnet:
    env.BINANCE_TESTNET === "1" || env.BINANCE_TESTNET.toLowerCase() === "true",
  encryptionKey: env.ENCRYPTION_KEY,
  tlsCaFile: env.TLS_CA_FILE,
  tlsInsecure:
    env.TLS_INSECURE === "1" || env.TLS_INSECURE.toLowerCase() === "true",
  logLevel: env.LOG_LEVEL,
  domArchive:
    env.DOM_ARCHIVE === "1" || env.DOM_ARCHIVE.toLowerCase() === "true",
  valueAreaFraction:
    env.VALUE_AREA_FRACTION > 0 && env.VALUE_AREA_FRACTION < 1
      ? env.VALUE_AREA_FRACTION
      : 0.7,
  tickSizeFor(symbol: string): number {
    if (symbol.startsWith("BTC")) return Number(process.env.TICK_SIZE_BTC ?? 0.1);
    if (symbol.startsWith("ETH")) return Number(process.env.TICK_SIZE_ETH ?? 0.01);
    return 0.01;
  },
};
