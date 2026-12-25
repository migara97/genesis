import { useEffect, useState } from "react";
import { fetchSnapshots, fetchValidationReport } from "./api";
import type { MarketSnapshot } from "./types";

interface Props {
  selected: string;
  onSelect: (symbol: string) => void;
}

interface PaperTotals {
  open: number;
  closed: number;
  averageR: number | null;
}

const REFRESH_MS = 10_000;
/** The book normally updates several times a second. */
const STALE_BOOK_MS = 30_000;

/** Every symbol the engine is running, not just the one on the desk. */
export function RunningCoins({ selected, onSelect }: Props) {
  const [coins, setCoins] = useState<MarketSnapshot[]>([]);
  const [totals, setTotals] = useState<PaperTotals | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        // No symbol: the report covers every coin on the active config.
        const [snaps, report] = await Promise.all([fetchSnapshots(), fetchValidationReport()]);
        if (cancel) return;
        const perf = report.performance as {
          openOrUnresolved: number;
          allOutcomes: { count: number; averageR: number | null };
        };
        // The desk coin comes first from the API; keep rows still when it changes.
        setCoins(snaps.sort((a, b) => a.symbol.localeCompare(b.symbol)));
        setTotals({
          open: perf.openOrUnresolved,
          closed: perf.allOutcomes.count,
          averageR: perf.allOutcomes.averageR,
        });
        setError(null);
      } catch {
        if (!cancel) setError("Cannot reach the API. The rows below may be out of date.");
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section className="markets running-coins" aria-label="Running coins">
      <div className="markets-bar">
        <strong>Running coins ({coins.length})</strong>
        <span className="muted">
          {totals
            ? `Paper trades, all coins: ${totals.open} open · ${totals.closed} closed · avg ${
                totals.averageR == null ? "–" : `${totals.averageR.toFixed(2)}R`
              }`
            : "loading…"}
        </span>
      </div>
      {error && <p className="disclaimer sell">{error}</p>}
      <div className="markets-table-wrap">
        <table className="table markets-table">
          <thead>
            <tr>
              <th>Coin</th>
              <th>Price</th>
              <th>Data</th>
              <th>Signal</th>
              <th>Entry</th>
              <th>Stop</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {coins.map((c) => {
              const live = c.book != null && Date.now() - c.book.timestamp < STALE_BOOK_MS;
              const state = describeSignal(c);
              const plan = state.open ? c.signal : undefined;
              return (
                <tr
                  key={c.symbol}
                  className={c.symbol === selected ? "selected" : undefined}
                  onClick={() => onSelect(c.symbol)}
                  style={{ cursor: "pointer" }}
                >
                  <td>{c.symbol}</td>
                  <td>{price(c.lastPrice)}</td>
                  <td className={live ? "buy" : "sell"}>{live ? "Live" : "No data"}</td>
                  <td className={state.tone}>{state.text}</td>
                  <td>{price(plan?.entry)}</td>
                  <td>{price(plan?.stopLoss)}</td>
                  <td>{price(plan?.takeProfit?.[0])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function describeSignal(c: MarketSnapshot): { text: string; tone: string; open: boolean } {
  const s = c.signal;
  if (!s || s.direction === "WAIT") return { text: "WAIT", tone: "muted", open: false };
  const tone = s.direction === "LONG" ? "buy" : "sell";
  if (s.lifecycle === "CONFIRMED" || s.lifecycle === "ACTIVE") {
    return { text: `${s.direction} open`, tone, open: true };
  }
  if (s.lifecycle === "PENDING_CONFIRM" || s.lifecycle === "WATCHING") {
    return { text: `${s.direction} confirming`, tone, open: false };
  }
  return { text: `${s.direction} closed`, tone: "muted", open: false };
}

function price(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "–";
  const digits = value >= 1_000 ? 2 : value >= 1 ? 3 : 5;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
