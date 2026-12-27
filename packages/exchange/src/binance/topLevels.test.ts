import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { topLevels } from "./topLevels.js";

const bySort = (side: Map<number, number>, limit: number, dir: 1 | -1) =>
  [...side.entries()]
    .map(([price, quantity]) => ({ price, quantity }))
    .sort((a, b) => dir * (b.price - a.price))
    .slice(0, limit);

describe("topLevels", () => {
  it("matches a full sort for any book size and insertion order", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const size of [0, 1, 49, 50, 51, 5000]) {
      for (const order of ["random", "up", "down"]) {
        const prices = Array.from({ length: size }, () => Math.round(rand() * 1e6) / 100);
        if (order === "up") prices.sort((a, b) => a - b);
        if (order === "down") prices.sort((a, b) => b - a);
        const side = new Map(prices.map((p) => [p, rand()] as const));
        for (const p of prices.slice(0, size / 10)) side.delete(p);
        assert.deepEqual(topLevels(side, 50, "highest"), bySort(side, 50, 1));
        assert.deepEqual(topLevels(side, 50, "lowest"), bySort(side, 50, -1));
      }
    }
  });
});
