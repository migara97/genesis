import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

export interface SecurityOptions {
  /** Shared secret for remote access. Empty = loopback-only, no token needed. */
  token: string;
  /** Browser origins allowed to call the API. */
  webOrigins: string[];
}

export const MIN_TOKEN_LENGTH = 24;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** This API can place orders, so it is only exposed beyond this machine with a token. */
export function resolveBindHost(
  host: string,
  token: string,
): { host: string; warning?: string } {
  if (LOOPBACK.has(host) || token.length >= MIN_TOKEN_LENGTH) return { host };
  return {
    host: "127.0.0.1",
    warning: `HOST=${host} ignored: set API_TOKEN (${MIN_TOKEN_LENGTH}+ characters) to expose the API beyond this machine. Listening on 127.0.0.1.`,
  };
}

function hostnameOf(hostHeader: string | undefined): string {
  try {
    return new URL(`http://${hostHeader ?? ""}`).hostname;
  } catch {
    return "";
  }
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Register before any route or plugin so it also covers /ws upgrades. */
export function registerSecurity(app: FastifyInstance, opts: SecurityOptions): void {
  const origins = new Set(opts.webOrigins);
  app.addHook("onRequest", async (req, reply) => {
    // CORS only hides responses; a foreign page could still trigger a POST or open /ws.
    const origin = req.headers.origin;
    if (origin != null && !origins.has(origin)) {
      return reply.code(403).send({ error: "Origin not allowed" });
    }
    if (!opts.token) {
      // Blocks DNS rebinding: a foreign hostname pointed at 127.0.0.1.
      if (!LOOPBACK.has(hostnameOf(req.headers.host))) {
        return reply.code(403).send({ error: "Host not allowed" });
      }
      return;
    }
    if (req.method === "OPTIONS" || req.url.split("?")[0] === "/health") return;
    if (!tokenMatches(req.headers.authorization, opts.token)) {
      return reply.code(401).send({ error: "Missing or invalid API token" });
    }
  });
}

const hour = z.number().int().min(0).max(24);

/** PUT /api/risk body. Bounds stop a typo or bad client from disabling the limits. */
export const riskPatchSchema = z
  .object({
    riskPercentPerTrade: z.number().positive().max(5),
    maxDailyLossPercent: z.number().positive().max(20),
    maxOpenPositions: z.number().int().min(1).max(20),
    maxDrawdownPercent: z.number().positive().max(50),
    minRiskReward: z.number().min(0).max(20),
    accountEquity: z.number().positive().finite(),
    tradingEnabled: z.boolean(),
    emergencyShutdown: z.boolean(),
    allowedSessionsUtc: z.array(z.object({ startHour: hour, endHour: hour })),
    sizingProfile: z.enum(["conservative", "standard", "aggressive"]),
    minEntryGrade: z.enum(["A+", "STANDARD"]),
  })
  .partial()
  .strict();
