import type { TradingSignal } from "@of/shared";
import { formatPrice } from "./formatMessage.js";
import { enqueueNotification, hasOutboxEvent } from "./outbox.js";
import { getNotificationPrefs } from "./prefs.js";

const REASONS: Partial<Record<TradingSignal["lifecycle"], string>> = {
  HIT_TP: "Take-profit reached",
  HIT_SL: "Stop-loss reached",
  INVALIDATED: "Opposing evidence",
  TIMEOUT: "Maximum hold time reached",
  EXPIRED: "Expired",
};

/**
 * Telegram message for a closed paper trade. Sent only when its entry was announced
 * there, so favorites and A+ filters carry over and no result arrives without an entry.
 */
export function notifyTradeClosed(args: {
  signal: TradingSignal;
  exitPrice: number;
  openedAt: number;
  closedAt: number;
  /** Net PnL per unit after costs, all partial exits included. */
  netPnl: number | null;
  rMultiple: number | null;
  partialExits: number;
}): void {
  const { signal, netPnl, rMultiple: r } = args;
  const prefs = getNotificationPrefs();
  if (!prefs.enabled || !prefs.telegramEnabled || !prefs.tpSlEnabled) return;
  const announced = (["HQ_BUY", "HQ_SELL", "ENTRY_CONFIRMED"] as const).some((event) =>
    hasOutboxEvent(signal.setupId, event, "telegram"),
  );
  if (!announced) return;

  const signed = (n: number, unit: string) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}${unit}`;
  const pct = netPnl != null && signal.entry ? (netPnl / signal.entry) * 100 : null;
  const result = r == null ? "" : ` — ${r > 0 ? "PROFIT" : "LOSS"} ${signed(r, "R")}`;
  const title = `TRADE CLOSED${result}`;
  const message = [
    `Coin: ${signal.symbol}`,
    `Direction: ${signal.direction}`,
    `Reason: ${REASONS[signal.lifecycle] ?? signal.lifecycle}`,
    `Entry Price: ${formatPrice(signal.entry)}`,
    `Exit Price: ${formatPrice(args.exitPrice)}`,
    pct == null ? null : `Net result: ${signed(pct, "%")} of position, after fees`,
    args.partialExits > 0 ? `Partial take-profits before close: ${args.partialExits}` : null,
    `Held: ${Math.max(0, Math.round((args.closedAt - args.openedAt) / 60_000))} min`,
    `Setup: ${signal.setupId.slice(0, 12)}`,
    "",
    "PAPER TRADING ONLY — no real money was used.",
  ]
    .filter((line) => line != null)
    .join("\n");

  enqueueNotification({
    setupId: signal.setupId,
    symbol: signal.symbol,
    eventType: "TRADE_CLOSED",
    channel: "telegram",
    payload: {
      title,
      message,
      symbol: signal.symbol,
      eventType: "TRADE_CLOSED",
      setupId: signal.setupId,
      direction: signal.direction,
      lifecycle: signal.lifecycle,
      price: args.exitPrice,
    },
  });
}
