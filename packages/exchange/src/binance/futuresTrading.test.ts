import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BinanceFuturesTradingAdapter, BinanceTradingError } from "./futuresTrading.js";

const realFetch = globalThis.fetch;
let calls: { method: string; url: URL }[] = [];

function mock(status: number, body: string | Error) {
  calls = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? "GET", url: new URL(url) });
    if (body instanceof Error) throw body;
    return new Response(body, { status });
  }) as typeof fetch;
}
const adapter = () => new BinanceFuturesTradingAdapter({ apiKey: "k", apiSecret: "s" }, "https://x.test");
const failure = async (p: Promise<unknown>) => {
  const err = await p.then(() => null, (e: unknown) => e);
  assert.ok(err instanceof BinanceTradingError);
  return err;
};

describe("BinanceFuturesTradingAdapter", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("sends stops to the Algo service as close-position orders", async () => {
    mock(200, '{"algoId":42,"algoStatus":"NEW"}');
    assert.deepEqual(await adapter().placeProtectiveStop("btcusdt", "SELL", 99.5, "id1"), { algoId: "42" });
    const { method, url } = calls[0]!;
    assert.equal(`${method} ${url.origin}${url.pathname}`, "POST https://x.test/fapi/v1/algoOrder");
    const p = Object.fromEntries(url.searchParams);
    assert.equal(p.algoType, "CONDITIONAL");
    assert.equal(p.type, "STOP_MARKET");
    assert.equal(p.triggerPrice, "99.5");
    assert.equal(p.closePosition, "true");
    // Binance refuses either of these together with closePosition.
    assert.equal(p.quantity, undefined);
    assert.equal(p.reduceOnly, undefined);
    assert.ok(p.signature && p.timestamp);
  });

  it("never sends exponent notation", async () => {
    mock(200, '{"orderId":1,"status":"FILLED","executedQty":"0.0000001"}');
    await adapter().placeMarketOrder("BTCUSDT", "BUY", 1e-7, { clientOrderId: "c" });
    assert.equal(calls[0]!.url.searchParams.get("quantity"), "0.0000001");
  });

  it("separates definite rejections from unknown outcomes", async () => {
    const place = () => adapter().placeMarketOrder("BTCUSDT", "BUY", 1, { clientOrderId: "c" });
    mock(400, '{"code":-2019,"msg":"Margin is insufficient."}');
    assert.deepEqual([(await failure(place())).code, (await failure(place())).unknown], [-2019, false]);
    mock(503, '{"code":-1,"msg":"Unknown error, please check your request or try again later."}');
    assert.equal((await failure(place())).unknown, true);
    mock(503, '{"code":-1,"msg":"Service Unavailable."}');
    assert.equal((await failure(place())).unknown, false);
    mock(0, new Error("socket hang up"));
    assert.equal((await failure(place())).unknown, true);
  });

  it("maps signed position amounts and drops empty rows", async () => {
    mock(200, JSON.stringify([
      { symbol: "A", positionAmt: "-2", entryPrice: "10", unRealizedProfit: "1" },
      { symbol: "B", positionAmt: "0", entryPrice: "0", unRealizedProfit: "0" },
    ]));
    assert.deepEqual(await adapter().getPositions(), [
      { symbol: "A", side: "SELL", quantity: 2, entryPrice: 10, unrealizedPnl: 1 },
    ]);
  });
});
