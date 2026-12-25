import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { TradingSignal } from "@of/shared";

// db.ts opens ./data/orderflow.db at import time: use a temp dir, never the real ledger.
const originalCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-closed-"));

describe("trade closed Telegram message", () => {
  let ledger: typeof import("../validation/paperLedger.js");
  let outbox: typeof import("./outbox.js");
  let prefs: typeof import("./prefs.js");
  let database: typeof import("../db.js");
  const t0 = Date.now() - 12 * 60_000;

  const signal = (setupId: string, over: Partial<TradingSignal> = {}): TradingSignal => ({
    id: setupId, setupId, symbol: "ETHUSDT", timestamp: t0, direction: "LONG",
    entry: 100, stopLoss: 99, takeProfit: [102, 103, 104], riskReward: 2, confidence: 0.5,
    confirmations: [], reasonsFor: [], reasonsAgainst: [], invalidation: [],
    orderFlowOk: true, structureOk: true, volumeOk: true, deltaOk: true,
    score: { longScore: 5, shortScore: 0, neutralScore: 0, independentFamilies: [], factors: [], modelNote: "" },
    evidence: [], entryGrade: "A+", lifecycle: "CONFIRMED", lifecycleUpdatedAt: t0, setupOpenedAt: t0,
    ...over,
  });
  const open = (setupId: string, announced = true) => {
    const s = signal(setupId);
    ledger.syncPaperTradeFromLifecycle({ previous: null, next: s, price: 100 });
    if (announced) {
      outbox.enqueueNotification({
        setupId, symbol: s.symbol, eventType: "HQ_BUY", channel: "telegram",
        payload: { title: "", message: "", symbol: s.symbol, eventType: "HQ_BUY", setupId, direction: "LONG", lifecycle: "CONFIRMED", price: 100 },
      });
    }
    return s;
  };
  const messages = (setupId: string) =>
    outbox.listNotificationHistory(200).filter((r) => r.setupId === setupId && r.eventType === "TRADE_CLOSED");

  before(async () => {
    process.chdir(tmp);
    database = await import("../db.js");
    assert.equal(path.dirname(path.dirname(database.db.name)), process.cwd());
    ledger = await import("../validation/paperLedger.js");
    outbox = await import("./outbox.js");
    prefs = await import("./prefs.js");
    prefs.updateNotificationPrefs({ enabled: true, telegramEnabled: true, tpSlEnabled: true });
  });
  after(() => {
    database.db.close();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("reports the ledger's net result once when the live lifecycle closes a trade", () => {
    const s = open("live");
    assert.equal(messages("live").length, 0);
    const closed = signal("live", { lifecycle: "HIT_SL", lifecycleUpdatedAt: t0 + 12 * 60_000 });
    const args = { previous: { ...s, lifecycle: "ACTIVE" as const }, next: closed, price: 99 };
    ledger.syncPaperTradeFromLifecycle(args);
    ledger.syncPaperTradeFromLifecycle(args);
    const [m, ...rest] = messages("live");
    assert.equal(rest.length, 0);
    assert.equal(m!.channel, "telegram");
    const trade = ledger.listPaperTrades({ symbol: "ETHUSDT" }).find((t) => t.setupId === "live")!;
    assert.equal(m!.payload.title, `TRADE CLOSED — LOSS ${trade.rMultiple!.toFixed(2)}R`);
    assert.match(m!.payload.message, /Stop-loss reached[\s\S]*Exit Price: 99[\s\S]*Held: 12 min/);
  });

  it("reports a trade closed after a restart, by price only", () => {
    open("orphan");
    ledger.updateOpenPaperTradesByPrice({ symbol: "ETHUSDT", price: 102, now: t0 + 60_000 });
    assert.match(messages("orphan")[0]!.payload.title, /^TRADE CLOSED — PROFIT \+1\.\d\dR$/);
  });

  it("does not report a partial take-profit as a close", () => {
    const s = open("partial");
    const tp1 = signal("partial", { lifecycle: "ACTIVE", tpHits: 1, scaleRemainingFrac: 0.5, lifecycleNote: "SCALE_TP1:0.5|" });
    ledger.syncPaperTradeFromLifecycle({ previous: s, next: tp1, price: 102 });
    assert.equal(messages("partial").length, 0);
    ledger.syncPaperTradeFromLifecycle({ previous: tp1, next: { ...tp1, lifecycle: "TIMEOUT" }, price: 101 });
    assert.match(messages("partial")[0]!.payload.message, /Partial take-profits before close: 1/);
  });

  it("stays silent without an announced entry or with exits switched off", () => {
    const close = (s: TradingSignal) =>
      ledger.syncPaperTradeFromLifecycle({ previous: s, next: { ...s, lifecycle: "HIT_TP" }, price: 104 });
    close(open("unannounced", false));
    prefs.updateNotificationPrefs({ tpSlEnabled: false });
    close(open("muted"));
    prefs.updateNotificationPrefs({ tpSlEnabled: true });
    assert.equal(messages("unannounced").length + messages("muted").length, 0);
  });
});
