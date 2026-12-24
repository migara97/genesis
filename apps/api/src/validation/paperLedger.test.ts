import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

// db.ts opens ./data/orderflow.db at import time, so move to a temp dir before
// importing it. These tests must never touch the real paper ledger.
const originalCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-ledger-"));
const MIN = 60_000;

describe("paper ledger staleness", () => {
  let ledger: typeof import("./paperLedger.js");
  let report: typeof import("./report.js");
  let database: typeof import("../db.js");

  before(async () => {
    process.chdir(tmp);
    database = await import("../db.js");
    ledger = await import("./paperLedger.js");
    report = await import("./report.js");
    assert.equal(path.dirname(path.dirname(database.db.name)), process.cwd());
  });

  after(() => {
    database.db.close();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const open = (id: string, symbol: string, ageMs: number) => {
    const at = Date.now() - ageMs;
    ledger.syncPaperTradeFromLifecycle({
      previous: null,
      next: {
        id,
        setupId: id,
        symbol,
        timestamp: at,
        setupOpenedAt: at,
        direction: "SHORT",
        entry: 100,
        stopLoss: 101,
        takeProfit: [98],
        confidence: 0.9,
        confirmations: [],
        lifecycle: "CONFIRMED",
        lifecycleUpdatedAt: at,
      } as never,
      price: 100,
    });
  };
  const outcome = (symbol: string) => ledger.listPaperTrades({ symbol })[0]?.outcome;

  it("still closes at TP and SL inside the max age", () => {
    open("tp", "TPUSDT", 5 * MIN);
    open("sl", "SLUSDT", 5 * MIN);
    ledger.updateOpenPaperTradesByPrice({ symbol: "TPUSDT", price: 97 });
    ledger.updateOpenPaperTradesByPrice({ symbol: "SLUSDT", price: 102 });
    assert.equal(outcome("TPUSDT"), "HIT_TP");
    assert.equal(outcome("SLUSDT"), "HIT_SL");
  });

  it("times out an old trade even when price is past its target", () => {
    open("old", "OLDUSDT", 16 * 24 * 60 * MIN);
    ledger.updateOpenPaperTradesByPrice({ symbol: "OLDUSDT", price: 80 });
    assert.equal(outcome("OLDUSDT"), "TIMEOUT");
  });

  it("leaves the setup the live lifecycle is managing alone", () => {
    open("live", "LIVEUSDT", 5 * MIN);
    const args = { symbol: "LIVEUSDT", price: 97 };
    assert.equal(ledger.updateOpenPaperTradesByPrice({ ...args, excludeSetupId: "live" }), 0);
    assert.equal(outcome("LIVEUSDT"), "OPEN");
    ledger.updateOpenPaperTradesByPrice(args);
    assert.equal(outcome("LIVEUSDT"), "HIT_TP");
  });

  it("report drops stale trades from every metric and counts them", () => {
    const r = report.buildValidationReport(undefined, { allConfigs: true });
    assert.equal(r.staleTradesExcluded, 1);
    assert.equal(r.performance.totalSetups, 3);
    assert.equal(r.performance.allOutcomes.count, 3);
  });
});
