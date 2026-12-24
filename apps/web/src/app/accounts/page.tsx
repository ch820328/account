"use client";

import dynamic from "next/dynamic";
import { AmountInput } from "@/components/AmountInput";
import { SkeletonAccountsPage, SkeletonCard, SkeletonTabPanel } from "@/components/Skeleton";
import { AccountOptions } from "@/components/AccountOptions";
import { useSession } from "@/lib/auth-client";
import { usePersistentTab } from "@/lib/use-persistent-tab";
import { SUPPORTED_CURRENCIES } from "@/lib/labels";
import { minorToDecimalInput } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { niceConfirm, niceToast } from "@/lib/confirm";
import { Tabs } from "@/components/ui/Tabs";
import { TAIWAN_BANKS } from "@/lib/banks";
import {
  type AccountRow,
  type GroupedAccount,
  getAccountMeta,
  parseErrorMessage,
} from "@/components/accounts/PhysicalCreditCard";
import {
  ASSET_SUBTYPES,
  AccountGroupCard,
} from "@/components/accounts/AccountGroupCard";
import { BankVirtualChunksPanel } from "@/components/accounts/BankVirtualChunksPanel";

const LendingPanel = dynamic(
  () => import("@/components/accounts/LendingPanel").then((m) => m.LendingPanel),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={160} /> },
);
const NetWorthPanel = dynamic(
  () => import("@/components/accounts/NetWorthPanel").then((m) => m.NetWorthPanel),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={160} /> },
);

const VALID_ACCOUNTS_TABS = ["accounts", "lending", "networth"] as const;
type AccountsTab = (typeof VALID_ACCOUNTS_TABS)[number];

export default function AccountsPage() {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const utils = trpc.useUtils();
  const [activeTab, setActiveTab] = usePersistentTab<AccountsTab>(
    "tab:accounts",
    VALID_ACCOUNTS_TABS,
    "accounts",
  );

  const accounts = trpc.accounts.listWithBalances.useQuery(undefined, {
    enabled: !!session?.user,
  });
  const rsuQuery = trpc.rsu.list.useQuery(undefined, { enabled: !!session?.user });
  const ratesQuery = trpc.accounts.activeFxRates.useQuery(undefined, { enabled: !!session?.user });

  const [name, setName] = useState("");
  const [subtype, setSubtype] = useState("bank");
  const [currency, setCurrency] = useState("TWD");
  const [openingBalance, setOpeningBalance] = useState("");
  const [parentId, setParentId] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [billingDay, setBillingDay] = useState("");
  const [repaymentDay, setRepaymentDay] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);

  const reportError = (msg: string | null) => {
    if (msg) void niceToast(msg, "error");
  };

  const [balanceDraft, setBalanceDraft] = useState("");

  const [editingMetaId, setEditingMetaId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editBankCode, setEditBankCode] = useState("");
  const [editAccountNumber, setEditAccountNumber] = useState("");
  const [editBillingDay, setEditBillingDay] = useState("");
  const [editRepaymentDay, setEditRepaymentDay] = useState("");
  const [editType, setEditType] = useState("");
  const [editParentId, setEditParentId] = useState("");

  const [editCardNumber, setEditCardNumber] = useState("");
  const [editCardExpiry, setEditCardExpiry] = useState("");
  const [editCardBrand, setEditCardBrand] = useState("visa");

  const invalidate = () =>
    Promise.all([
      utils.accounts.listWithBalances.invalidate(),
      utils.accounts.list.invalidate(),
      utils.netWorth.summary.invalidate(),
      utils.rsu.list.invalidate(),
    ]);

  const create = trpc.accounts.create.useMutation({
    onSuccess: async () => {
      await invalidate();
      setName("");
      setOpeningBalance("");
      setParentId("");
      setBankCode("");
      setAccountNumber("");
      setBillingDay("");
      setRepaymentDay("");
    },
    onError: (e) => reportError(parseErrorMessage(e)),
  });

  const setBalance = trpc.accounts.setBalance.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingMetaId(null);
    },
    onError: (e) => reportError(parseErrorMessage(e)),
  });

  const deleteAccount = trpc.accounts.delete.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingMetaId(null);
    },
    onError: (e) => reportError(parseErrorMessage(e)),
  });

  const update = trpc.accounts.update.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingMetaId(null);
    },
    onError: (e) => reportError(parseErrorMessage(e)),
  });

  const handleSaveCreditMeta = (
    id: string,
    nextName: string,
    nextParentId: string,
    nextBankCode: string,
    nextBillingDay: string,
    nextCardNumber: string,
    nextCardExpiry: string,
    nextCardBrand: string,
    balance?: string,
    prevBalanceMinor?: bigint
  ) => {
    update.mutate({
      id,
      name: nextName || undefined,
      parentId: nextParentId || null,
      bankCode: nextBankCode || null,
      accountNumber: null,
      billingDay: nextBillingDay ? Number(nextBillingDay) : null,
      cardNumber: nextCardNumber || null,
      cardExpiry: nextCardExpiry || null,
      cardBrand: nextCardBrand || null,
    });
    if (balance !== undefined && prevBalanceMinor !== undefined) {
      const targetAcc = accounts.data?.find((item) => item.accountId === id);
      const cleanBalance = balance.replace(/,/g, "").trim();
      const currentDecimalStr = minorToDecimalInput(prevBalanceMinor, targetAcc?.currency || "TWD");
      if (cleanBalance && cleanBalance !== currentDecimalStr) {
        setBalance.mutate({ id, balance: cleanBalance });
      }
    }
  };

  const handleSaveAccountEdit = (a: AccountRow, includeType = false) => {
    const resolvedEditType = (["cash", "bank", "credit", "broker", "wallet", "loan", "mortgage"] as const).find(
      (t) => t === editType,
    );
    update.mutate({
      id: a.accountId,
      name: editName || undefined,
      ...(includeType ? { type: resolvedEditType } : { parentId: editParentId || null }),
      bankCode: editBankCode || null,
      accountNumber: editAccountNumber || null,
      billingDay: editBillingDay ? Number(editBillingDay) : null,
      repaymentDay: editRepaymentDay ? Number(editRepaymentDay) : null,
    });
    const cleanDraft = balanceDraft.replace(/,/g, "").trim();
    const currentDecimalStr = minorToDecimalInput(a.balanceMinor, a.currency);
    if (cleanDraft && cleanDraft !== currentDecimalStr) {
      setBalance.mutate({
        id: a.accountId,
        balance: cleanDraft,
      });
    }
  };

  const handleDelete = async (id: string, targetName: string) => {
    const ok = await niceConfirm(
      "確認刪除帳戶",
      `確定要永久刪除「${targetName}」嗎？此操作無法復原，請再次確認。`,
      "danger"
    );
    if (ok) deleteAccount.mutate({ id });
  };

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  if (isPending || !session?.user) {
    return (
      <>
        <SkeletonAccountsPage />
      </>
    );
  }

  const assetAccounts = ((accounts.data ?? []) as AccountRow[]).filter((a) => !a.isLiability || a.type === "credit");
  const primaryAccounts = assetAccounts.filter((a) => !a.parentId);

  const getGroupKey = (a: AccountRow): string => {
    if (a.parentId) {
      const parent = assetAccounts.find((p) => p.accountId === a.parentId);
      return parent ? getGroupKey(parent) : `account_${a.parentId}`;
    }
    if (a.bankCode) return `bank_${a.bankCode}`;
    if (a.type === "cash") return "cash";
    if (a.type === "wallet") return "wallet";
    if (a.type === "broker") return `broker_${a.accountId}`;
    return `account_${a.accountId}`;
  };

  const getGroupName = (key: string, groupAccounts: AccountRow[]): string => {
    if (key.startsWith("bank_")) {
      const code = key.replace("bank_", "");
      const bankName = TAIWAN_BANKS[code];
      const names = new Map<string, number>();
      for (const a of groupAccounts) {
        if (a.name) names.set(a.name, (names.get(a.name) ?? 0) + 1);
      }
      let maxCount = 0;
      let bestName = "";
      for (const [n, count] of names.entries()) {
        if (count > maxCount) {
          maxCount = count;
          bestName = n;
        }
      }
      return bestName || bankName || `銀行 (${code})`;
    }
    if (key === "cash") return "現金";
    if (key === "wallet") return "電子錢包";
    if (key.startsWith("broker_")) {
      return groupAccounts[0]?.name || "證券帳戶";
    }
    if (key.startsWith("account_")) {
      const accId = key.replace("account_", "");
      const acc = assetAccounts.find((a) => a.accountId === accId);
      if (acc) return acc.name;
    }
    return groupAccounts[0]?.name || "其他帳戶";
  };

  const getGroupSubtitle = (key: string, groupAccounts: AccountRow[]): string => {
    if (key.startsWith("bank_")) {
      const code = key.replace("bank_", "");
      const bankName = TAIWAN_BANKS[code];
      return bankName ? `${bankName} (${code})` : `銀行代碼: ${code}`;
    }
    if (key === "cash") return "實體貨幣與現金";
    if (key === "wallet") return "電子支付與錢包";
    if (key.startsWith("broker_")) return "證券帳戶";
    if (key.startsWith("account_")) {
      const accId = key.replace("account_", "");
      const acc = assetAccounts.find((a) => a.accountId === accId);
      if (acc) return getAccountMeta(acc);
    }
    return groupAccounts[0] ? getAccountMeta(groupAccounts[0]) : "";
  };

  const base = "TWD";
  const rates = ratesQuery.data?.rates ?? [];
  const getRate = (curr: string): number => {
    if (curr === "TWD") return 1;
    return rates.find((r) => r.currency === curr)?.rate ?? 1;
  };

  const groupsMap = new Map<string, AccountRow[]>();
  const accountIdToGroupKey = new Map<string, string>();
  let fallbackBrokerGroupKey: string | null = null;
  for (const a of assetAccounts) {
    if (a.archived) continue;
    const key = getGroupKey(a);
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key)!.push(a);
    accountIdToGroupKey.set(a.accountId, key);
    if (!fallbackBrokerGroupKey && (a.type === "broker" || a.name.includes("GSU"))) {
      fallbackBrokerGroupKey = key;
    }
  }

  // Inject already-released (vested) & remaining (pending) GSU/RSU holdings directly into the GSU broker card,
  // hiding the $0 USD cash shell row when the user wires all sale proceeds back to Fubon USD.
  const activeRsus = rsuQuery.data?.filter((r) => r.active) ?? [];
  const injectedIntoBrokerGroup = new Set<string>();
  for (const r of activeRsus) {
    const targetGroupKey =
      (r.brokerAccountId && accountIdToGroupKey.get(r.brokerAccountId)) || fallbackBrokerGroupKey;
    if (!targetGroupKey || !groupsMap.has(targetGroupKey)) continue;

    const effectivePrice = Number(r.currentPrice || r.estimatedPrice || 0);
    const vestedHeldQty = r.vests
      .filter((v) => v.status === "vested")
      .reduce((sum, v) => {
        const gross = Number(v.quantity || 0);
        const stc = Number(v.sellToCoverPct ?? r.sellToCoverPct ?? 0);
        const net = gross * (1 - stc / 100);
        const sold = Array.isArray(v.sells)
          ? v.sells.reduce((s: number, x) => s + Number(x.quantity || 0), 0)
          : 0;
        return sum + Math.max(0, net - sold);
      }, 0);
    const pendingQty = r.vests
      .filter((v) => v.status === "pending")
      .reduce((sum, v) => sum + Number(v.quantity || 0), 0);

    // Drop the empty $0 broker cash shell row so only vested & pending stock rows are shown
    if (!injectedIntoBrokerGroup.has(targetGroupKey)) {
      const filtered = groupsMap
        .get(targetGroupKey)!
        .filter((a) => !(a.type === "broker" && a.balanceMinor === 0n));
      groupsMap.set(targetGroupKey, filtered);
      injectedIntoBrokerGroup.add(targetGroupKey);
    }

    if (vestedHeldQty > 0) {
      const vestedVal = vestedHeldQty * effectivePrice;
      const vestedBase = BigInt(Math.round(vestedVal * getRate(r.priceCurrency) * 100));
      groupsMap.get(targetGroupKey)!.push({
        accountId: `rsu_vested_${r.id}`,
        name: `${r.name} (${r.symbol}) · 已解鎖持股 ${vestedHeldQty} 股`,
        type: "rsu",
        currency: r.priceCurrency,
        balanceMinor: BigInt(Math.round(vestedVal * 100)),
        isLiability: false,
        balanceBaseMinor: vestedBase,
        baseCurrency: "TWD",
        bankCode: null,
        accountNumber: null,
      });
    }

    if (pendingQty > 0) {
      const pendingVal = pendingQty * (1 - Number(r.sellToCoverPct) / 100) * effectivePrice;
      const pendingBase = BigInt(Math.round(pendingVal * getRate(r.priceCurrency) * 100));
      groupsMap.get(targetGroupKey)!.push({
        accountId: `rsu_pending_${r.id}`,
        name: `${r.name} (${r.symbol}) · 剩餘待解鎖 ${pendingQty} 股`,
        type: "rsu",
        currency: r.priceCurrency,
        balanceMinor: BigInt(Math.round(pendingVal * 100)),
        isLiability: false,
        balanceBaseMinor: pendingBase,
        baseCurrency: "TWD",
        bankCode: null,
        accountNumber: null,
      });
    }
  }

  const groupedAssets: GroupedAccount[] = [];
  for (const [key, list] of groupsMap.entries()) {
    const totalBaseMinor = list.reduce(
      (sum, a) => sum + (a.isLiability ? -(a.balanceBaseMinor ?? 0n) : (a.balanceBaseMinor ?? 0n)),
      0n
    );

    const currencyMap = new Map<
      string,
      {
        assetBalanceMinor: bigint;
        creditBalanceMinor: bigint;
        hasAsset: boolean;
        hasCredit: boolean;
      }
    >();
    let foreignEquivalentBaseMinor = 0n;

    for (const a of list) {
      const isCredit = a.type === "credit" || a.isLiability;
      const curr = a.currency;
      if (!currencyMap.has(curr)) {
        currencyMap.set(curr, {
          assetBalanceMinor: 0n,
          creditBalanceMinor: 0n,
          hasAsset: false,
          hasCredit: false,
        });
      }
      const entry = currencyMap.get(curr)!;
      if (isCredit) {
        entry.creditBalanceMinor += a.balanceMinor;
        entry.hasCredit = true;
      } else {
        entry.assetBalanceMinor += a.balanceMinor;
        entry.hasAsset = true;
      }

      if (a.currency !== "TWD" && a.balanceBaseMinor !== undefined) {
        foreignEquivalentBaseMinor += isCredit ? -a.balanceBaseMinor : a.balanceBaseMinor;
      }
    }

    const totalsByCurrency = Array.from(currencyMap.entries())
      .map(([curr, item]) => ({
        currency: curr,
        balanceMinor: item.assetBalanceMinor - item.creditBalanceMinor,
        assetBalanceMinor: item.assetBalanceMinor,
        creditBalanceMinor: item.creditBalanceMinor,
        hasAsset: item.hasAsset,
        hasCredit: item.hasCredit,
        netBalanceMinor: item.assetBalanceMinor - item.creditBalanceMinor,
      }))
      .sort((x, y) => (x.currency === "TWD" ? -1 : y.currency === "TWD" ? 1 : x.currency.localeCompare(y.currency)));

    list.sort((x, y) => (x.currency === "TWD" ? -1 : y.currency === "TWD" ? 1 : x.currency.localeCompare(y.currency)));

    groupedAssets.push({
      id: key,
      name: injectedIntoBrokerGroup.has(key) ? "GSU 股票帳戶" : getGroupName(key, list),
      subtitle: injectedIntoBrokerGroup.has(key) ? "已解鎖持股 ＆ 剩餘待解鎖估值" : getGroupSubtitle(key, list),
      accounts: list,
      totalBaseMinor,
      totalsByCurrency,
      foreignEquivalentBaseMinor,
    });
  }

  // Only show standalone GSU grant card if there is no linked broker account group
  if (activeRsus.length > 0 && injectedIntoBrokerGroup.size === 0) {
    let rsuTotalBase = 0n;
    const rsuAccounts: AccountRow[] = [];
    for (const r of activeRsus) {
      const pendingQty = r.vests.filter((v) => v.status === "pending").reduce((sum, v) => sum + Number(v.quantity), 0);
      const effectivePrice = Number(r.currentPrice || r.estimatedPrice || 0);
      const valueAfterSellToCover = pendingQty * (1 - Number(r.sellToCoverPct) / 100) * effectivePrice;
      const valueInBase = BigInt(Math.round(valueAfterSellToCover * getRate(r.priceCurrency) * 100));
      rsuTotalBase += valueInBase;
      rsuAccounts.push({
        accountId: `rsu_${r.id}`,
        name: `${r.name} (${r.symbol}) · 待解鎖 ${pendingQty} 股`,
        type: "rsu",
        currency: r.priceCurrency,
        balanceMinor: BigInt(Math.round(valueAfterSellToCover * 100)),
        isLiability: false,
        balanceBaseMinor: valueInBase,
        baseCurrency: "TWD",
        bankCode: null,
        accountNumber: null,
      });
    }
    groupedAssets.push({
      id: "rsu_group",
      name: "GSU 股票授予",
      subtitle: "未領取股票估值折算",
      accounts: rsuAccounts,
      totalBaseMinor: rsuTotalBase,
      totalsByCurrency: [
        {
          currency: "TWD",
          balanceMinor: rsuTotalBase,
          assetBalanceMinor: rsuTotalBase,
          creditBalanceMinor: 0n,
          hasAsset: true,
          hasCredit: false,
          netBalanceMinor: rsuTotalBase,
        },
      ],
      foreignEquivalentBaseMinor: 0n,
    });
  }

  groupedAssets.sort((x, y) => {
    const getOrder = (id: string) => {
      if (id === "cash") return 1;
      if (id === "wallet") return 2;
      if (id.startsWith("bank_")) return 3;
      if (id === "rsu_group") return 5;
      return 4;
    };
    const orderX = getOrder(x.id);
    const orderY = getOrder(y.id);
    if (orderX !== orderY) return orderX - orderY;
    return x.name.localeCompare(y.name);
  });

  return (
    <>
      <div className="container">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0 }}>帳戶與資產負債中心</h1>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
              一站管理台幣／外幣活存與信用卡、房貸借貸排程、以及總淨值與投資持股。
            </p>
          </div>
          {activeTab === "accounts" && (
            <button
              type="button"
              className="btn"
              style={{ padding: "8px 16px", fontSize: 13, fontWeight: 700 }}
              onClick={() => setShowCreateForm((v) => !v)}
            >
              {showCreateForm ? "收合新增表單 ▲" : "＋ 新增帳戶 / 信用卡"}
            </button>
          )}
        </div>

        {/* Unified 3-Tab Switcher */}
        <Tabs
          ariaLabel="帳戶與資產分頁"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { id: "accounts", label: "🏦 活存與信用卡", accent: "blue" },
            { id: "lending", label: "🏠 房貸與借貸", accent: "teal" },
            { id: "networth", label: "📈 淨值與投資持股", accent: "indigo" },
          ]}
        />

        {activeTab === "lending" && <LendingPanel embedded />}
        {activeTab === "networth" && <NetWorthPanel embedded />}

        {activeTab === "accounts" && (
          <>
        {(showCreateForm || (!accounts.isLoading && groupedAssets.length === 0)) && (
          <form
            className="card"
            style={{ marginBottom: 20 }}
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate({
                name: parentId && !name ? (primaryAccounts.find((p) => p.accountId === parentId)?.name ?? name) : name,
                side: subtype === "credit" ? "liability" : "asset",
                subtype,
                currency,
                openingBalance: openingBalance || undefined,
                parentId: parentId || undefined,
                bankCode: bankCode || undefined,
                accountNumber: accountNumber || undefined,
                billingDay: billingDay ? Number(billingDay) : undefined,
                repaymentDay: repaymentDay ? Number(repaymentDay) : undefined,
              });
            }}
          >
          <div className="grid cols-3">
            <label>
              名稱
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="台新薪轉 (隸屬主帳戶時可不填)" />
            </label>
            <label>
              類型
              <select value={subtype} onChange={(e) => setSubtype(e.target.value)}>
                {ASSET_SUBTYPES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              幣別
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={subtype === "cash" || subtype === "wallet" ? "grid cols-2" : "grid cols-3"} style={{ marginTop: 12 }}>
            <label>
              目前餘額
              <AmountInput value={openingBalance} onChange={setOpeningBalance} placeholder="0" />
            </label>
            <label>
              隸屬主帳戶 (可選)
              <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">獨立帳戶 / 新增主帳戶</option>
                <AccountOptions accounts={primaryAccounts} />
              </select>
            </label>
            {subtype !== "cash" && subtype !== "wallet" && subtype !== "broker" && (
              <label>
                銀行代碼 (如 822)
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    value={bankCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBankCode(val);
                      if (TAIWAN_BANKS[val] && !name) {
                        setName(TAIWAN_BANKS[val]);
                      }
                    }}
                    placeholder="822"
                    maxLength={3}
                  />
                  {TAIWAN_BANKS[bankCode] && (
                    <span style={{ fontSize: "11px", color: "var(--income)", whiteSpace: "nowrap" }}>
                      ✓ {TAIWAN_BANKS[bankCode]}
                    </span>
                  )}
                </div>
              </label>
            )}
            {subtype === "broker" && (
              <label>
                證券帳號 (可選)
                <input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} placeholder="123456789012" />
              </label>
            )}
          </div>

          {subtype === "bank" && (
            <div className="grid cols-1" style={{ marginTop: 12 }}>
              <label>
                銀行帳號 (可選)
                <input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} placeholder="123456789012" />
              </label>
            </div>
          )}

          {(subtype === "credit" || subtype === "loan" || subtype === "mortgage") && (
            <div className="grid cols-1" style={{ marginTop: 12 }}>
              <label style={{ color: "var(--accent)", fontWeight: "600" }}>
                對應主扣款 / 開戶銀行（指定這張信用卡/貸款掛在哪個銀行下）
                <select value={parentId} onChange={(e) => setParentId(e.target.value)} style={{ marginTop: 4 }}>
                  <option value="">(自動依名稱配對 / 獨立帳戶)</option>
                  {(accounts.data ?? [])
                    .filter((a) => a.type === "bank" && !a.archived)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.currency})
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}

          <button className="btn" style={{ marginTop: 14 }} disabled={create.isPending}>
            {create.isPending ? "新增中…" : "新增帳戶"}
          </button>
          </form>
        )}

        {accounts.isLoading ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
            <SkeletonCard height={160} />
            <SkeletonCard height={160} />
            <SkeletonCard height={160} />
          </div>
        ) : !groupedAssets.length ? (
          <div className="muted">尚無帳戶。</div>
        ) : (
          <>
            <BankVirtualChunksPanel />
            <div className="list" style={{ display: "grid", gap: "20px" }}>
            {groupedAssets.map((g) => (
              <AccountGroupCard
                key={g.id}
                group={g}
                base={base}
                editingMetaId={editingMetaId}
                editName={editName}
                editParentId={editParentId}
                editBankCode={editBankCode}
                editAccountNumber={editAccountNumber}
                editBillingDay={editBillingDay}
                editRepaymentDay={editRepaymentDay}
                editType={editType}
                editCardNumber={editCardNumber}
                editCardExpiry={editCardExpiry}
                editCardBrand={editCardBrand}
                balanceDraft={balanceDraft}
                setEditingMetaId={setEditingMetaId}
                setEditName={setEditName}
                setEditParentId={setEditParentId}
                setEditBankCode={setEditBankCode}
                setEditAccountNumber={setEditAccountNumber}
                setEditBillingDay={setEditBillingDay}
                setEditRepaymentDay={setEditRepaymentDay}
                setEditType={setEditType}
                setEditCardNumber={setEditCardNumber}
                setEditCardExpiry={setEditCardExpiry}
                setEditCardBrand={setEditCardBrand}
                setBalanceDraft={setBalanceDraft}
                assetAccounts={assetAccounts}
                invalidate={invalidate}
                setError={reportError}
                onSaveCreditMeta={handleSaveCreditMeta}
                onSaveAccountEdit={handleSaveAccountEdit}
                onDelete={handleDelete}
                isSaving={update.isPending || setBalance.isPending}
                isDeleting={deleteAccount.isPending}
              />
            ))}
            </div>
          </>
        )}
          </>
        )}
      </div>
    </>
  );
}
