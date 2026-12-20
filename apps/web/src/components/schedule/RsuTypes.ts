export type RsuGrantRow = {
  id: string;
  name: string;
  symbol: string;
  market: "TW" | "US";
  brokerAccountId: string | null;
  totalQuantity: string;
  startDate: string;
  periods: number;
  frequency?: "monthly" | "quarterly";
  estimatedPrice?: string | null;
  sellToCoverPct: string;
  isDummy?: boolean;
  grantUsdAmount?: string | null;
  active: boolean;
  vestedCount: number;
  nextVest: { vestDate: string; quantity: string } | null;
  currentPrice: string | null;
  priceCurrency: string;
  vests: {
    id: string;
    grantId: string;
    periodIndex: number;
    vestDate: string;
    quantity: string;
    status: "pending" | "vested" | "sold";
    vestPrice: string | null;
    sellToCoverPct: string | null;
    soldDate: string | null;
    soldPrice: string | null;
    soldFee: string | null;
    sells?: {
      id: string;
      soldDate: string;
      quantity: string;
      soldPrice: string;
      soldFee: string;
      receivedAmount: string;
      receivedAccountId: string;
    }[];
    attachments?: {
      id: string;
      filename: string;
      sizeBytes: number;
      note: string | null;
    }[];
  }[];
};
