import type { BookLevel } from "@of/shared";

/**
 * Best `limit` levels, best price first. Runs on every depth update, so it scans
 * once instead of copying and sorting a book that keeps growing during a session.
 */
export function topLevels(
  side: ReadonlyMap<number, number>,
  limit: number,
  best: "highest" | "lowest",
): BookLevel[] {
  const sign = best === "highest" ? 1 : -1;
  const prices: number[] = [];
  for (const price of side.keys()) {
    if (prices.length === limit) {
      if (sign * price <= sign * prices[limit - 1]!) continue;
      prices.pop();
    }
    let i = prices.length;
    while (i > 0 && sign * price > sign * prices[i - 1]!) {
      prices[i] = prices[i - 1]!;
      i -= 1;
    }
    prices[i] = price;
  }
  return prices.map((price) => ({ price, quantity: side.get(price)! }));
}
