import { type Database, fxRates, instruments, priceSnapshots, rsuGrants } from "@acc/db";
import { and, desc, eq } from "drizzle-orm";
import { getBaseCurrency } from "./currency";
import { findOrCreateInstrument } from "./rsu";
import { ingestFxRates, ingestPrices, todayIsoDate } from "./sync";

const FX_QUOTE_CURRENCIES = [
  "TWD",
  "USD",
  "EUR",
  "JPY",
  "CNY",
  "HKD",
  "GBP",
  "AUD",
  "SGD",
  "KRW",
];

/** Primary FX provider: open.er-api.com (no key). Returns quote→rate map. */
async function fetchFxPrimary(base: string): Promise<Record<string, number>> {
  const res = await fetch(`https://open.er-api.com/v6/latest/${base}`);
  if (!res.ok) throw new Error(`FX HTTP ${res.status}`);
  const data = (await res.json()) as {
    result?: string;
    rates?: Record<string, number>;
    "error-type"?: string;
  };
  if (data.result !== "success" || !data.rates) {
    throw new Error(`FX API error: ${data["error-type"] ?? "unknown"}`);
  }
  return data.rates;
}

/** Fallback FX provider: fawazahmed0 currency-api (no key), lowercase keys. */
async function fetchFxFallback(base: string): Promise<Record<string, number>> {
  const b = base.toLowerCase();
  const res = await fetch(
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${b}.json`,
  );
  if (!res.ok) throw new Error(`FX fallback HTTP ${res.status}`);
  const data = (await res.json()) as Record<string, Record<string, number>>;
  const table = data[b] ?? {};
  const upper: Record<string, number> = {};
  for (const [k, v] of Object.entries(table)) upper[k.toUpperCase()] = v;
  return upper;
}

/**
 * Refresh FX rates, storing base(BASE) → quote(F) so net-worth conversion can
 * invert them. Tries the primary provider then falls back to a second source.
 */
export async function refreshFxRates(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<{ written: number; source: string }> {
  const base = getBaseCurrency();

  let table: Record<string, number>;
  let source: string;
  try {
    table = await fetchFxPrimary(base);
    source = "open.er-api.com";
  } catch {
    table = await fetchFxFallback(base);
    source = "currency-api";
  }

  const rates = FX_QUOTE_CURRENCIES.filter((q) => q !== base && table[q] != null).map(
    (quote) => ({ base, quote, rate: String(table[quote]) }),
  );

  const { written } = await ingestFxRates(db, { asOf, source, rates });
  return { written, source };
}

interface TwseStockRow {
  Code: string;
  ClosingPrice: string;
}

async function fetchTwPrices(symbols: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const res = await fetch(
    "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    { headers: { Accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`TWSE HTTP ${res.status}`);
  const list = (await res.json()) as TwseStockRow[];
  const byCode = new Map(list.map((r) => [r.Code, r.ClosingPrice]));
  for (const symbol of symbols) {
    const price = byCode.get(symbol);
    if (price && price !== "--" && price !== "") out.set(symbol, price);
  }
  return out;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUsPriceYahoo(symbol: string): Promise<string | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol.toUpperCase())}?interval=1d&range=5d`;
  const res = await fetchWithTimeout(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      Accept: "application/json",
    },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    chart?: {
      result?: Array<{
        meta?: { regularMarketPrice?: number; previousClose?: number; chartPreviousClose?: number };
      }>;
    };
  };
  const meta = data?.chart?.result?.[0]?.meta;
  const num = meta?.regularMarketPrice ?? meta?.previousClose ?? meta?.chartPreviousClose;
  if (typeof num !== "number" || !Number.isFinite(num) || num <= 0) return null;
  return num.toFixed(2);
}

async function fetchUsPriceStooq(symbol: string): Promise<string | null> {
  // stooq CSV: Symbol,Date,Time,Open,High,Low,Close,Volume
  const res = await fetchWithTimeout(
    `https://stooq.com/q/l/?s=${symbol.toLowerCase()}.us&f=sd2t2ohlcv&h&e=csv`,
  );
  if (!res.ok) return null;
  const csv = (await res.text()).trim();
  const lines = csv.split("\n");
  const cols = lines[1]?.split(",");
  const close = cols?.[6];
  if (!close || close === "N/D") return null;
  return close;
}

async function fetchUsPrice(symbol: string): Promise<{ price: string; source: string } | null> {
  try {
    const yahoo = await fetchUsPriceYahoo(symbol);
    if (yahoo) return { price: yahoo, source: "yahoo" };
  } catch {
    // fall through to stooq
  }
  try {
    const stooq = await fetchUsPriceStooq(symbol);
    if (stooq) return { price: stooq, source: "stooq" };
  } catch {
    // ignore
  }
  return null;
}

/**
 * Best-effort price refresh for instruments we track (including active RSU grant symbols).
 * TW via TWSE OpenAPI, US via Yahoo Finance (with Stooq fallback).
 * Tolerant: partial failures don't abort the whole run.
 */
export async function refreshPrices(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<{ updated: number; failed: number }> {
  // Ensure every active RSU grant symbol has an instrument row so prices stay fresh
  const activeRsu = await db
    .select({ symbol: rsuGrants.symbol, market: rsuGrants.market })
    .from(rsuGrants)
    .where(eq(rsuGrants.active, true));
  for (const g of activeRsu) {
    await findOrCreateInstrument(db, g.symbol.toUpperCase(), g.market);
  }

  const rows = await db.select().from(instruments);
  let updated = 0;
  let failed = 0;

  const tw = rows.filter((r) => r.market === "TW");
  const us = rows.filter((r) => r.market === "US");

  if (tw.length > 0) {
    try {
      const prices = await fetchTwPrices(tw.map((r) => r.symbol));
      const batch = tw
        .filter((r) => prices.has(r.symbol))
        .map((r) => ({
          symbol: r.symbol,
          market: "TW" as const,
          price: prices.get(r.symbol)!,
          currency: r.currency,
        }));
      if (batch.length) {
        const { written } = await ingestPrices(db, { asOf, source: "twse", prices: batch });
        updated += written;
      }
    } catch {
      failed += tw.length;
    }
  }

  for (const inst of us) {
    try {
      const quote = await fetchUsPrice(inst.symbol);
      if (quote) {
        await ingestPrices(db, {
          asOf,
          source: quote.source,
          prices: [{ symbol: inst.symbol, market: "US", price: quote.price, currency: inst.currency }],
        });
        updated += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return { updated, failed };
}

/**
 * On-demand live stock price + FX refresh specifically for a user's active RSU grants.
 * Caches for `maxAgeMinutes` (default 15m) unless `force: true` is passed.
 * Never throws so callers can safely invoke it during read queries.
 */
export async function refreshRsuStockPrices(
  db: Database,
  userId: string,
  options: { force?: boolean; maxAgeMinutes?: number } = {},
): Promise<{ updated: number; fxUpdated: boolean; refreshedAt: string }> {
  const { force = false, maxAgeMinutes = 15 } = options;
  const asOf = todayIsoDate();
  const nowMs = Date.now();
  const maxAgeMs = maxAgeMinutes * 60 * 1000;

  let updated = 0;
  let fxUpdated = false;

  try {
    const grants = await db
      .select({ symbol: rsuGrants.symbol, market: rsuGrants.market })
      .from(rsuGrants)
      .where(and(eq(rsuGrants.userId, userId), eq(rsuGrants.active, true)));

    if (grants.length === 0) {
      return { updated: 0, fxUpdated: false, refreshedAt: new Date().toISOString() };
    }

    const seen = new Set<string>();
    const uniquePairs: { symbol: string; market: "TW" | "US" }[] = [];
    for (const g of grants) {
      const sym = g.symbol.toUpperCase();
      const mkt = g.market as "TW" | "US";
      const key = `${sym}_${mkt}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniquePairs.push({ symbol: sym, market: mkt });
      }
    }

    const staleTw: string[] = [];
    const staleUs: string[] = [];

    for (const pair of uniquePairs) {
      const instId = await findOrCreateInstrument(db, pair.symbol, pair.market);
      if (!force) {
        const [latest] = await db
          .select({ createdAt: priceSnapshots.createdAt, asOf: priceSnapshots.asOf })
          .from(priceSnapshots)
          .where(eq(priceSnapshots.instrumentId, instId))
          .orderBy(desc(priceSnapshots.asOf), desc(priceSnapshots.createdAt))
          .limit(1);
        if (latest && latest.asOf >= asOf && nowMs - latest.createdAt.getTime() < maxAgeMs) {
          continue;
        }
      }
      if (pair.market === "TW") staleTw.push(pair.symbol);
      else staleUs.push(pair.symbol);
    }

    if (staleTw.length > 0) {
      try {
        const twMap = await fetchTwPrices(staleTw);
        const batch = staleTw
          .filter((sym) => twMap.has(sym))
          .map((sym) => ({
            symbol: sym,
            market: "TW" as const,
            price: twMap.get(sym)!,
            currency: "TWD",
          }));
        if (batch.length > 0) {
          const { written } = await ingestPrices(db, { asOf, source: "twse", prices: batch });
          updated += written;
        }
      } catch {
        // best-effort
      }
    }

    for (const sym of staleUs) {
      try {
        const quote = await fetchUsPrice(sym);
        if (quote) {
          await ingestPrices(db, {
            asOf,
            source: quote.source,
            prices: [{ symbol: sym, market: "US", price: quote.price, currency: "USD" }],
          });
          updated += 1;
        }
      } catch {
        // best-effort
      }
    }

    // Refresh FX if any US grant exists and FX is stale or forced
    if (uniquePairs.some((p) => p.market === "US")) {
      let needFx = force;
      if (!needFx) {
        const [latestFx] = await db
          .select({ asOf: fxRates.asOf, createdAt: fxRates.createdAt })
          .from(fxRates)
          .where(eq(fxRates.quote, "USD"))
          .orderBy(desc(fxRates.asOf), desc(fxRates.createdAt))
          .limit(1);
        if (!latestFx || latestFx.asOf < asOf) {
          needFx = true;
        }
      }
      if (needFx) {
        try {
          await refreshFxRates(db, asOf);
          fxUpdated = true;
        } catch {
          // best-effort
        }
      }
    }
  } catch {
    // never block caller
  }

  return { updated, fxUpdated, refreshedAt: new Date().toISOString() };
}
