import { createHmac } from "node:crypto";
import type {
  ExchangeCredentials,
  ExchangeOrderResult,
  ExchangePosition,
  ExchangeTradingAdapter,
} from "../types.js";

export const BINANCE_FUTURES_REST = "https://fapi.binance.com";
export const BINANCE_FUTURES_TESTNET_REST = "https://demo-fapi.binance.com";
const TIMEOUT_MS = 10_000;

export class BinanceTradingError extends Error {
  constructor(
    message: string,
    /** Binance error code, when the exchange answered. */
    readonly code: number | null,
    /** True when the request may have executed despite the error — never treat as a failure. */
    readonly unknown: boolean,
  ) {
    super(message);
  }
}

/** Order does not exist (GET /fapi/v1/order). */
export const BINANCE_ORDER_NOT_FOUND = -2013;

/** Plain decimal text; String(1e-7) would send exponent notation. */
function decimal(n: number): string {
  return n.toFixed(10).replace(/\.?0+$/, "");
}

/**
 * Live Binance USD-M trading adapter (one-way position mode).
 * Must only be used when ExecutionMode=LIVE and confirmLiveTrading=true.
 * Secrets never leave the server process.
 */
export class BinanceFuturesTradingAdapter implements ExchangeTradingAdapter {
  readonly id = "binance-futures";

  constructor(
    private readonly credentials: ExchangeCredentials,
    private readonly baseUrl: string = BINANCE_FUTURES_REST,
  ) {}

  async placeMarketOrder(
    symbol: string,
    side: "BUY" | "SELL",
    quantity: number,
    opts: { clientOrderId: string; reduceOnly?: boolean },
  ): Promise<ExchangeOrderResult> {
    const params: Record<string, string> = {
      symbol: symbol.toUpperCase(),
      side,
      type: "MARKET",
      quantity: decimal(quantity),
      newClientOrderId: opts.clientOrderId,
      newOrderRespType: "RESULT",
    };
    if (opts.reduceOnly) params.reduceOnly = "true";
    return toOrderResult(await this.signedRequest("POST", "/fapi/v1/order", params));
  }

  async getOrder(symbol: string, clientOrderId: string): Promise<ExchangeOrderResult> {
    return toOrderResult(
      await this.signedRequest("GET", "/fapi/v1/order", {
        symbol: symbol.toUpperCase(),
        origClientOrderId: clientOrderId,
      }),
    );
  }

  /**
   * Conditional orders live on the Algo service; /fapi/v1/order rejects them (-4120).
   * closePosition covers the whole position whatever quantity actually filled.
   */
  async placeProtectiveStop(
    symbol: string,
    side: "BUY" | "SELL",
    triggerPrice: number,
    clientAlgoId: string,
  ): Promise<{ algoId: string }> {
    const data = (await this.signedRequest("POST", "/fapi/v1/algoOrder", {
      algoType: "CONDITIONAL",
      symbol: symbol.toUpperCase(),
      side,
      type: "STOP_MARKET",
      triggerPrice: decimal(triggerPrice),
      closePosition: "true",
      workingType: "CONTRACT_PRICE",
      clientAlgoId,
    })) as { algoId?: string | number };
    if (data.algoId == null) {
      throw new BinanceTradingError("Stop response had no algoId", null, true);
    }
    return { algoId: String(data.algoId) };
  }

  async cancelProtectiveStop(clientAlgoId: string): Promise<void> {
    await this.signedRequest("DELETE", "/fapi/v1/algoOrder", { clientAlgoId });
  }

  async cancelOrder(symbol: string, orderId: string): Promise<void> {
    await this.signedRequest("DELETE", "/fapi/v1/order", {
      symbol: symbol.toUpperCase(),
      orderId,
    });
  }

  async getPositions(): Promise<ExchangePosition[]> {
    const rows = (await this.signedRequest("GET", "/fapi/v3/positionRisk", {})) as {
      symbol: string;
      positionAmt: string;
      entryPrice: string;
      unRealizedProfit: string;
    }[];
    return rows
      .filter((r) => Number(r.positionAmt) !== 0)
      .map((r) => ({
        symbol: r.symbol,
        side: Number(r.positionAmt) > 0 ? ("BUY" as const) : ("SELL" as const),
        quantity: Math.abs(Number(r.positionAmt)),
        entryPrice: Number(r.entryPrice),
        unrealizedPnl: Number(r.unRealizedProfit),
      }));
  }

  async isHedgeMode(): Promise<boolean> {
    const data = (await this.signedRequest("GET", "/fapi/v1/positionSide/dual", {})) as {
      dualSidePosition: boolean;
    };
    return data.dualSidePosition;
  }

  async getBalance(): Promise<{ asset: string; free: number; locked: number }[]> {
    const rows = (await this.signedRequest("GET", "/fapi/v2/balance", {})) as {
      asset: string;
      balance: string;
      availableBalance: string;
    }[];
    return rows.map((r) => ({
      asset: r.asset,
      free: Number(r.availableBalance),
      locked: Number(r.balance) - Number(r.availableBalance),
    }));
  }

  private async signedRequest(
    method: string,
    path: string,
    params: Record<string, string>,
  ): Promise<unknown> {
    const query = new URLSearchParams({ ...params, timestamp: String(Date.now()) });
    const signature = createHmac("sha256", this.credentials.apiSecret)
      .update(query.toString())
      .digest("hex");
    query.set("signature", signature);
    let res: Response;
    let body: string;
    try {
      res = await fetch(`${this.baseUrl}${path}?${query.toString()}`, {
        method,
        headers: { "X-MBX-APIKEY": this.credentials.apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await res.text();
    } catch (err) {
      throw new BinanceTradingError(
        `Binance ${method} ${path}: no response (${(err as Error).message})`,
        null,
        true,
      );
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      // Handled below: a non-JSON body is never a usable answer.
    }
    if (!res.ok || parsed == null) {
      const { code, msg } = (parsed ?? {}) as { code?: number; msg?: string };
      // -1006/-1007 and 503 "Unknown error": the matching engine may have executed it.
      const unknown =
        parsed == null ||
        code === -1006 ||
        code === -1007 ||
        (res.status === 503 && /unknown error/i.test(msg ?? ""));
      // Never include api secret; body may contain order details only
      throw new BinanceTradingError(
        `Binance trading error ${res.status}: ${body.slice(0, 300)}`,
        code ?? null,
        unknown,
      );
    }
    return parsed;
  }
}

function toOrderResult(raw: unknown): ExchangeOrderResult {
  const r = raw as {
    orderId: string | number;
    status?: string;
    executedQty?: string;
    avgPrice?: string;
  };
  return {
    orderId: String(r.orderId),
    status: r.status ?? "NEW",
    executedQty: Number(r.executedQty ?? 0),
    avgPrice: Number(r.avgPrice ?? 0),
  };
}
