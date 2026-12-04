import type { OrderBookSnapshot } from "@of/shared";
import { db } from "../db.js";
import { config } from "../config.js";

const TOP_N = 20;

/** Persist top-of-book snapshots when DOM_ARCHIVE is enabled. */
export function archiveDomSnapshot(book: OrderBookSnapshot): void {
  if (!config.domArchive) return;
  try {
    const bids = book.bids.slice(0, TOP_N);
    const asks = book.asks.slice(0, TOP_N);
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const mid =
      bestBid != null && bestAsk != null ? (bestBid + bestAsk) / 2 : null;
    const bidLiq = bids.reduce((s, l) => s + l.quantity, 0);
    const askLiq = asks.reduce((s, l) => s + l.quantity, 0);
    const imbalance =
      bidLiq + askLiq > 0 ? (bidLiq - askLiq) / (bidLiq + askLiq) : null;
    db.prepare(
      `
      INSERT INTO dom_tape (
        exchange, symbol, timestamp, best_bid, best_ask, mid, imbalance, bids_json, asks_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      book.exchange,
      book.symbol,
      book.timestamp,
      bestBid,
      bestAsk,
      mid,
      imbalance,
      JSON.stringify(bids),
      JSON.stringify(asks),
    );
  } catch {
    // Archive must never break the live hub.
  }
}

export function countDomSnapshots(symbol: string, exchange: string): number {
  try {
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM dom_tape WHERE symbol = ? AND exchange = ?`)
      .get(symbol.toUpperCase(), exchange) as { n: number };
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}
