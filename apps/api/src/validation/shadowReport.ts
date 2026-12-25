/**
 * Read-only report: how shadow entries would have performed with one fixed plan
 * (recorded stop, 2R target, full exit). Run: npm run shadow:report -w @of/api
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { DEFAULT_CONFIG_VERSION, computeCostedPnl } from "@of/orderflow";

const MINUTE = 60_000;
const TARGET_R = 2;
const HOLD_MINUTES = [30, 240];
/** Same floor the paper report uses before a result may be claimed. */
const MIN_SAMPLES = 100;

export interface MinuteBar {
  openTime: number;
  high: number;
  low: number;
  close: number;
}

/** Net R after costs. Bars start with the first full minute after entry; stop wins ties. */
export function resolveShadowOutcome(
  signal: { side: "LONG" | "SHORT"; entry: number; stopLoss: number; openedAt: number },
  bars: MinuteBar[],
  holdMinutes: number,
): number | null {
  const start = Math.ceil(signal.openedAt / MINUTE) * MINUTE;
  const held = bars.filter(
    (b) => b.openTime >= start && b.openTime < start + holdMinutes * MINUTE,
  );
  if (held.length < holdMinutes) return null;

  const long = signal.side === "LONG";
  const risk = Math.abs(signal.entry - signal.stopLoss);
  const target = signal.entry + (long ? 1 : -1) * TARGET_R * risk;
  let exit = held[held.length - 1]!.close;
  let closedAt = start + holdMinutes * MINUTE;
  for (const bar of held) {
    const stopHit = long ? bar.low <= signal.stopLoss : bar.high >= signal.stopLoss;
    const targetHit = long ? bar.high >= target : bar.low <= target;
    if (!stopHit && !targetHit) continue;
    exit = stopHit ? signal.stopLoss : target;
    closedAt = bar.openTime + MINUTE;
    break;
  }
  return computeCostedPnl({ ...signal, exit, closedAt }).rMultiple;
}

/** Mean R with a 95% interval clustered by UTC day, because the coins move together. */
export function summarizeShadow(rows: { openedAt: number; r: number }[]) {
  const n = rows.length;
  if (n === 0) return { n, days: 0, mean: null, low: null, high: null };
  const mean = rows.reduce((sum, x) => sum + x.r, 0) / n;
  const byDay = new Map<number, number>();
  for (const x of rows) {
    const day = Math.floor(x.openedAt / 86_400_000);
    byDay.set(day, (byDay.get(day) ?? 0) + x.r - mean);
  }
  const days = byDay.size;
  if (days < 2) return { n, days, mean, low: null, high: null };
  const sumSq = [...byDay.values()].reduce((sum, d) => sum + d * d, 0);
  const half = (1.96 * Math.sqrt((sumSq * days) / (days - 1))) / n;
  return { n, days, mean, low: mean - half, high: mean + half };
}

interface ShadowRow {
  symbol: string;
  side: "LONG" | "SHORT";
  openedAt: number;
  entry: number;
  stopLoss: number;
  blocked: number;
}

async function fetchBars(symbol: string, openedAt: number): Promise<MinuteBar[]> {
  const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1m&startTime=${openedAt}&limit=241`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Binance klines ${symbol}: HTTP ${res.status}`);
  const raw = (await res.json()) as [number, string, string, string, string][];
  return raw
    .filter((k) => k[0] + MINUTE <= Date.now())
    .map((k) => ({ openTime: k[0], high: +k[2], low: +k[3], close: +k[4] }));
}

async function main(): Promise<void> {
  const database = new Database(path.resolve(process.cwd(), "data/orderflow.db"), {
    readonly: true,
  });
  const rows = database
    .prepare(
      `SELECT symbol, side, opened_at AS openedAt, entry, stop_loss AS stopLoss,
              target_blocked AS blocked
       FROM shadow_signals WHERE exchange = 'binance' AND config_version = ? ORDER BY opened_at`,
    )
    .all(DEFAULT_CONFIG_VERSION) as ShadowRow[];
  database.close();

  const samples: { row: ShadowRow; bars: MinuteBar[] }[] = [];
  for (const row of rows) samples.push({ row, bars: await fetchBars(row.symbol, row.openedAt) });

  console.log(`Shadow signals: ${rows.length} (${rows.filter((r) => r.blocked).length} target-blocked)`);
  const fmt = (x: number | null) => (x == null ? "n/a" : x.toFixed(2));
  for (const hold of HOLD_MINUTES) {
    const done = samples.flatMap(({ row, bars }) => {
      const r = resolveShadowOutcome(row, bars, hold);
      return r == null ? [] : [{ symbol: row.symbol, openedAt: row.openedAt, r }];
    });
    const all = summarizeShadow(done);
    console.log(
      `${hold}m: n=${all.n} days=${all.days} avgR=${fmt(all.mean)} 95%=[${fmt(all.low)}, ${fmt(all.high)}]` +
        (all.n < MIN_SAMPLES ? ` (need ${MIN_SAMPLES}+ before judging)` : ""),
    );
    for (const symbol of new Set(done.map((d) => d.symbol))) {
      const s = summarizeShadow(done.filter((d) => d.symbol === symbol));
      console.log(`  ${symbol}: n=${s.n} avgR=${fmt(s.mean)}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
