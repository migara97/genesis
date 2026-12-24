import assert from "node:assert/strict";
import { describe, it } from "node:test";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { registerSecurity, resolveBindHost, riskPatchSchema } from "./security.js";

const UI = "http://localhost:5173";
const TOKEN = "t".repeat(24);

async function build(token = "") {
  const app = Fastify();
  registerSecurity(app, { token, webOrigins: [UI] });
  await app.register(websocket);
  app.get("/health", async () => ({ ok: true }));
  app.post("/api/orders", async () => ({ placed: true }));
  app.register(async (i) => {
    i.get("/ws", { websocket: true }, (s) => s.close());
  });
  await app.ready();
  const post = async (headers: Record<string, string>) =>
    (await app.inject({ method: "POST", url: "/api/orders", headers })).statusCode;
  return { app, post };
}

describe("API access", () => {
  it("allows the local UI and local tools without a token", async () => {
    const { app, post } = await build();
    assert.equal(await post({ host: "localhost:5173", origin: UI }), 200);
    assert.equal(await post({ host: "127.0.0.1:8080" }), 200);
    await app.close();
  });

  it("blocks foreign and null origins, and rebinding hostnames", async () => {
    const { app, post } = await build();
    assert.equal(await post({ host: "localhost:8080", origin: "https://evil.example" }), 403);
    assert.equal(await post({ host: "localhost:8080", origin: "null" }), 403);
    assert.equal(await post({ host: "evil.example:8080" }), 403);
    assert.equal(await post({ host: "localhost.evil.example" }), 403);
    await app.close();
  });

  it("covers websocket upgrades", async () => {
    const { app } = await build();
    await assert.rejects(
      app.injectWS("/ws", { headers: { host: "localhost", origin: "https://evil.example" } }),
      /403/,
    );
    const ok = await app.injectWS("/ws", { headers: { host: "localhost", origin: UI } });
    ok.terminate();
    await app.close();
  });

  it("requires the exact token once one is configured, except for /health", async () => {
    const { app, post } = await build(TOKEN);
    const host = "192.168.1.5:8080";
    assert.equal(await post({ host }), 401);
    assert.equal(await post({ host, authorization: `Bearer ${TOKEN}x` }), 401);
    assert.equal(await post({ host, authorization: `Bearer ${TOKEN}` }), 200);
    assert.equal((await app.inject({ url: "/health", headers: { host } })).statusCode, 200);
    await app.close();
  });

  it("binds beyond loopback only with a long enough token", () => {
    assert.equal(resolveBindHost("0.0.0.0", "").host, "127.0.0.1");
    assert.ok(resolveBindHost("0.0.0.0", "short").warning);
    assert.deepEqual(resolveBindHost("0.0.0.0", TOKEN), { host: "0.0.0.0" });
    assert.deepEqual(resolveBindHost("localhost", ""), { host: "localhost" });
  });
});

describe("risk patch validation", () => {
  it("accepts what the UI sends and rejects values that disable limits", () => {
    assert.ok(riskPatchSchema.safeParse({ sizingProfile: "conservative" }).success);
    assert.ok(riskPatchSchema.safeParse({ riskPercentPerTrade: 0.5 }).success);
    for (const bad of [
      { riskPercentPerTrade: 1000 },
      { riskPercentPerTrade: null },
      { maxDailyLossPercent: 0 },
      { maxOpenPositions: 1.5 },
      { unknownField: 1 },
    ]) {
      assert.equal(riskPatchSchema.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });
});
