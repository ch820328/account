import {
  type Database,
  type DbExecutor,
  holdings,
  instruments,
  priceSnapshots,
  rsuGrants,
  rsuVests,
  rsuSells,
} from "@acc/db";
import { and, desc, eq, lte, inArray } from "drizzle-orm";
import { parseIsoDate } from "./recurring";
import { addMonthsIso, calculateVestDateIso, splitQuantityCeiling } from "./rsu-math";
import { todayIsoDate } from "./sync";

export { splitQuantityCeiling, addMonthsIso, calculateVestDateIso };

/** Shares remaining after selling `sellToCoverPct`% to cover withholding tax. */
export function netVestQuantity(quantity: string, sellToCoverPct: string | number): string {
  const pct = Number(sellToCoverPct) || 0;
  const clamped = Math.min(100, Math.max(0, pct));
  const net = Number(quantity) * (1 - clamped / 100);
  // Keep up to 4 decimals (fractional RSUs are common), trim trailing zeros.
  return String(Number(net.toFixed(4)));
}

/** Pure builder for the vest rows of a grant (no DB access). */
export function rsuVestRows(
  grantId: string,
  totalQuantity: string,
  startDate: string,
  periods: number,
  frequency: "monthly" | "quarterly" = "monthly",
  customVests?: { periodIndex: number; vestDate?: string; quantity: string }[]
) {
  if (customVests && customVests.length > 0) {
    return customVests.map((v, i) => ({
      grantId,
      periodIndex: v.periodIndex || i + 1,
      vestDate: v.vestDate || calculateVestDateIso(startDate, i, frequency),
      quantity: String(v.quantity),
      status: "pending" as const,
    }));
  }

  const quantities = splitQuantityCeiling(totalQuantity, periods);
  return quantities.map((quantity, i) => ({
    grantId,
    periodIndex: i + 1,
    vestDate: calculateVestDateIso(startDate, i, frequency),
    quantity,
    status: "pending" as const,
  }));
}

export async function buildRsuVestSchedule(
  db: DbExecutor,
  grantId: string,
  totalQuantity: string,
  startDate: string,
  periods: number,
): Promise<void> {
  await db.insert(rsuVests).values(rsuVestRows(grantId, totalQuantity, startDate, periods));
}

export async function findOrCreateInstrument(
  db: DbExecutor,
  symbol: string,
  market: string,
): Promise<string> {
  const [existing] = await db
    .select({ id: instruments.id })
    .from(instruments)
    .where(
      and(
        eq(instruments.symbol, symbol),
        eq(instruments.market, market as "TW" | "US"),
      ),
    )
    .limit(1);
  if (existing) return existing.id;

  await db
    .insert(instruments)
    .values({
      symbol,
      market: market as "TW" | "US",
      name: symbol,
      currency: market === "TW" ? "TWD" : "USD",
      type: "stock",
    })
    .onConflictDoNothing({ target: [instruments.symbol, instruments.market] });

  const [created] = await db
    .select({ id: instruments.id })
    .from(instruments)
    .where(and(eq(instruments.symbol, symbol), eq(instruments.market, market as "TW" | "US")))
    .limit(1);
  return created!.id;
}

export interface ProcessRsuResult {
  processed: number;
  vested: number;
}

export async function processDueRsuVests(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<ProcessRsuResult> {
  const due = await db
    .select({
      vest: rsuVests,
      grant: rsuGrants,
    })
    .from(rsuVests)
    .innerJoin(rsuGrants, eq(rsuVests.grantId, rsuGrants.id))
    .where(
      and(
        eq(rsuGrants.active, true),
        eq(rsuGrants.isDummy, false),
        eq(rsuVests.status, "pending"),
        lte(rsuVests.vestDate, asOf),
      ),
    );

  let vested = 0;

  for (const { vest, grant } of due) {
    const instrumentId = await findOrCreateInstrument(db, grant.symbol, grant.market);

    // Find the stock price on/before the vestDate
    const [priceSnap] = await db
      .select({ price: priceSnapshots.price })
      .from(priceSnapshots)
      .where(
        and(
          eq(priceSnapshots.instrumentId, instrumentId),
          lte(priceSnapshots.asOf, vest.vestDate)
        )
      )
      .orderBy(desc(priceSnapshots.asOf))
      .limit(1);
    const vestPrice = priceSnap?.price ?? grant.estimatedPrice ?? "0";

    // Atomic: lock the vest row + re-check pending status so concurrent workers
    // can never double-vest or desynchronize total vested holdings.
    let didVest = false;
    await db.transaction(async (tx) => {
      const [freshVest] = await tx
        .select()
        .from(rsuVests)
        .where(eq(rsuVests.id, vest.id))
        .for("update")
        .limit(1);

      if (!freshVest || freshVest.status !== "pending") {
        return;
      }

      await tx
        .update(rsuVests)
        .set({
          status: "vested",
          vestPrice,
          sellToCoverPct: freshVest.sellToCoverPct ?? grant.sellToCoverPct,
        })
        .where(eq(rsuVests.id, freshVest.id));

      // Recompute authoritative holdings across ALL vested-minus-sold lots of the grant
      // so earlier vested lots are never omitted when the first holdings row is created.
      await recalculateRsuHoldings(tx, grant.id);
      didVest = true;
    });
    if (didVest) vested += 1;
  }

  return { processed: due.length, vested };
}

export async function previewRsuSchedule(
  totalQuantity: string,
  startDate: string,
  periods: number,
): Promise<{ periodIndex: number; vestDate: string; quantity: string }[]> {
  const quantities = splitQuantityCeiling(totalQuantity, periods);
  return quantities.map((quantity, i) => ({
    periodIndex: i + 1,
    vestDate: addMonthsIso(startDate, i),
    quantity,
  }));
}

export async function recalculateRsuHoldings(
  db: DbExecutor,
  grantId: string,
): Promise<void> {
  const [grant] = await db
    .select()
    .from(rsuGrants)
    .where(eq(rsuGrants.id, grantId))
    .limit(1);

  if (!grant || !grant.brokerAccountId) return;

  const instrumentId = await findOrCreateInstrument(db, grant.symbol, grant.market);

  const allVests = await db
    .select()
    .from(rsuVests)
    .where(and(eq(rsuVests.grantId, grantId)));

  let totalVestedNetShares = 0;
  let totalCostMinor = 0n;

  for (const v of allVests) {
    if (v.status === "vested" || v.status === "sold") {
      const pct = v.sellToCoverPct !== null && v.sellToCoverPct !== undefined ? v.sellToCoverPct : grant.sellToCoverPct;
      const netQty = Number(v.quantity) * (1 - Number(pct) / 100);
      totalVestedNetShares += netQty;

      const price = Number(v.vestPrice || grant.estimatedPrice || 0);
      const costBaseMinor = BigInt(Math.round(netQty * price * 100));
      totalCostMinor += costBaseMinor;
    }
  }

  const vestIds = allVests.map((v) => v.id);
  let totalSoldShares = 0;

  if (vestIds.length > 0) {
    const sells = await db
      .select()
      .from(rsuSells)
      .where(and(inArray(rsuSells.vestId, vestIds)));

    for (const s of sells) {
      totalSoldShares += Number(s.quantity);
    }
  }

  const currentShares = totalVestedNetShares - totalSoldShares;

  const [holding] = await db
    .select()
    .from(holdings)
    .where(
      and(
        eq(holdings.userId, grant.userId),
        eq(holdings.instrumentId, instrumentId),
        eq(holdings.accountId, grant.brokerAccountId)
      )
    )
    .limit(1);

  if (currentShares > 0) {
    const scaledShares = BigInt(Math.round(totalVestedNetShares * 10000));
    const avgCostMinor = scaledShares > 0n ? (totalCostMinor * 10000n) / scaledShares : 0n;
    if (holding) {
      await db
        .update(holdings)
        .set({
          quantity: String(currentShares),
          avgCostMinor,
          costCurrency: grant.market === "TW" ? "TWD" : "USD",
          updatedAt: new Date(),
        })
        .where(eq(holdings.id, holding.id));
    } else {
      await db.insert(holdings).values({
        userId: grant.userId,
        instrumentId,
        accountId: grant.brokerAccountId,
        quantity: String(currentShares),
        avgCostMinor,
        costCurrency: grant.market === "TW" ? "TWD" : "USD",
      });
    }
  } else {
    if (holding) {
      await db.delete(holdings).where(eq(holdings.id, holding.id));
    }
  }
}

export interface VestedRsuBrokerSummary {
  brokerAccountId: string | null;
  symbol: string;
  market: string;
  currency: string;
  heldShares: number;
  unitPrice: number;
  nativeMinor: bigint;
  baseMinor: bigint;
  monthInflowBaseMinor: bigint;
}

/**
 * Single source of truth for valuing already-vested, unsold RSU/GSU shares per broker account.
 * Used by net-worth, account balances, and dashboard cashflow Sankey to stay 100% consistent.
 */
export async function getVestedRsuValuation(
  db: Database,
  userId: string,
  options?: {
    asOfDate?: string;
    monthStr?: string;
    defaultBrokerAccountId?: string | null;
    toBase?: (minor: bigint, currency: string) => bigint;
  },
): Promise<{
  items: VestedRsuBrokerSummary[];
  byBrokerAccountId: Map<string, { heldShares: number; nativeMinor: bigint; baseMinor: bigint; monthInflowBaseMinor: bigint; currency: string; symbol: string }>;
  totalBaseMinor: bigint;
}> {
  const toBase = options?.toBase ?? ((m) => m);
  const grants = await db
    .select({
      id: rsuGrants.id,
      symbol: rsuGrants.symbol,
      market: rsuGrants.market,
      brokerAccountId: rsuGrants.brokerAccountId,
      estimatedPrice: rsuGrants.estimatedPrice,
      sellToCoverPct: rsuGrants.sellToCoverPct,
    })
    .from(rsuGrants)
    .where(and(eq(rsuGrants.userId, userId), eq(rsuGrants.active, true), eq(rsuGrants.isDummy, false)));

  if (grants.length === 0) {
    return { items: [], byBrokerAccountId: new Map(), totalBaseMinor: 0n };
  }

  // Look up latest market quotes from instruments + priceSnapshots so valuation matches holdings
  const latestPriceBySymbolMarket = new Map<string, number>();
  const instRows = await db
    .select({ id: instruments.id, symbol: instruments.symbol, market: instruments.market })
    .from(instruments);
  const instMap = new Map(
    instRows.map((inst) => [inst.id, `${inst.symbol.toUpperCase()}::${inst.market}`]),
  );
  if (instRows.length > 0) {
    const snaps = await db
      .select({ instrumentId: priceSnapshots.instrumentId, price: priceSnapshots.price })
      .from(priceSnapshots)
      .where(inArray(priceSnapshots.instrumentId, instRows.map((i) => i.id)))
      .orderBy(desc(priceSnapshots.asOf));
    for (const s of snaps) {
      const symKey = instMap.get(s.instrumentId);
      if (symKey && !latestPriceBySymbolMarket.has(symKey)) {
        const num = Number(s.price);
        if (num > 0) latestPriceBySymbolMarket.set(symKey, num);
      }
    }
  }

  const grantIds = grants.map((g) => g.id);
  const grantById = new Map(grants.map((g) => [g.id, g]));

  const vests = await db
    .select({
      id: rsuVests.id,
      grantId: rsuVests.grantId,
      vestDate: rsuVests.vestDate,
      quantity: rsuVests.quantity,
      status: rsuVests.status,
      vestPrice: rsuVests.vestPrice,
      sellToCoverPct: rsuVests.sellToCoverPct,
    })
    .from(rsuVests)
    .where(and(inArray(rsuVests.grantId, grantIds), eq(rsuVests.status, "vested")));

  if (vests.length === 0) {
    return { items: [], byBrokerAccountId: new Map(), totalBaseMinor: 0n };
  }

  const vestIds = vests.map((v) => v.id);
  const sells = await db
    .select({
      vestId: rsuSells.vestId,
      quantity: rsuSells.quantity,
    })
    .from(rsuSells)
    .where(inArray(rsuSells.vestId, vestIds));

  const soldQtyByVestId = new Map<string, number>();
  for (const s of sells) {
    soldQtyByVestId.set(s.vestId, (soldQtyByVestId.get(s.vestId) ?? 0) + Number(s.quantity || 0));
  }

  const aggMap = new Map<string, VestedRsuBrokerSummary>();
  const byBrokerAccountId = new Map<
    string,
    { heldShares: number; nativeMinor: bigint; baseMinor: bigint; monthInflowBaseMinor: bigint; currency: string; symbol: string }
  >();
  let totalBaseMinor = 0n;

  for (const v of vests) {
    if (options?.asOfDate && v.vestDate > options.asOfDate) continue;
    const g = grantById.get(v.grantId);
    if (!g) continue;

    const grossQty = Number(v.quantity || 0);
    const stc = Number(v.sellToCoverPct ?? g.sellToCoverPct ?? 0);
    const netAfterStc = grossQty * (1 - stc / 100);
    const soldQty = soldQtyByVestId.get(v.id) ?? 0;
    const heldQty = Math.max(0, netAfterStc - soldQty);
    if (heldQty <= 0) continue;

    const livePrice = latestPriceBySymbolMarket.get(`${g.symbol.toUpperCase()}::${g.market}`);
    const unitPrice = livePrice ?? (Number(g.estimatedPrice || v.vestPrice || 0) || 0);
    if (unitPrice <= 0) continue;

    const currency = g.market === "TW" ? "TWD" : "USD";
    const nativeMinor = BigInt(Math.round(heldQty * unitPrice * 100));
    const baseMinor = toBase(nativeMinor, currency);
    const monthInflowBaseMinor =
      options?.monthStr && v.vestDate.startsWith(options.monthStr) ? baseMinor : 0n;

    const brokerId = g.brokerAccountId ?? options?.defaultBrokerAccountId ?? null;
    totalBaseMinor += baseMinor;

    const itemKey = `${brokerId ?? "__none__"}::${g.symbol}::${g.market}`;
    const prevItem = aggMap.get(itemKey);
    if (prevItem) {
      prevItem.heldShares = Number((prevItem.heldShares + heldQty).toFixed(4));
      prevItem.nativeMinor += nativeMinor;
      prevItem.baseMinor += baseMinor;
      prevItem.monthInflowBaseMinor += monthInflowBaseMinor;
    } else {
      aggMap.set(itemKey, {
        brokerAccountId: brokerId,
        symbol: g.symbol,
        market: g.market,
        currency,
        heldShares: Number(heldQty.toFixed(4)),
        unitPrice,
        nativeMinor,
        baseMinor,
        monthInflowBaseMinor,
      });
    }

    if (brokerId) {
      const prevB = byBrokerAccountId.get(brokerId);
      if (prevB) {
        prevB.heldShares = Number((prevB.heldShares + heldQty).toFixed(4));
        prevB.nativeMinor += nativeMinor;
        prevB.baseMinor += baseMinor;
        prevB.monthInflowBaseMinor += monthInflowBaseMinor;
      } else {
        byBrokerAccountId.set(brokerId, {
          heldShares: Number(heldQty.toFixed(4)),
          nativeMinor,
          baseMinor,
          monthInflowBaseMinor,
          currency,
          symbol: g.symbol,
        });
      }
    }
  }

  return {
    items: Array.from(aggMap.values()),
    byBrokerAccountId,
    totalBaseMinor,
  };
}
