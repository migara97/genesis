import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeSessionBias, tercileInRange } from "./sessionBias.js";

describe("sessionBias", () => {
  it("maps close high + poc high to bullish continuation", () => {
    const snap = computeSessionBias({
      priorOpen: 100,
      priorHigh: 110,
      priorLow: 100,
      priorClose: 109,
      priorPoc: 108,
    });
    assert.equal(snap.bias, "bullish_continuation");
    assert.equal(snap.closeTercile, "high");
    assert.equal(snap.pocTercile, "high");
  });

  it("maps close low + poc high to rally_sell", () => {
    const snap = computeSessionBias({
      priorOpen: 109,
      priorHigh: 110,
      priorLow: 100,
      priorClose: 101,
      priorPoc: 108,
    });
    assert.equal(snap.bias, "rally_sell");
  });

  it("tercile helpers split the range", () => {
    assert.equal(tercileInRange(100, 100, 110), "low");
    assert.equal(tercileInRange(105, 100, 110), "mid");
    assert.equal(tercileInRange(109, 100, 110), "high");
  });
});
