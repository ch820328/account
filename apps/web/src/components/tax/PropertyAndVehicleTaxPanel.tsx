"use client";

import React from "react";
import {
  CAR_TAX_TIERS,
  EV_CAR_HP_TIERS,
  HOUSE_TAX_RATE_PRESETS,
  LAND_TAX_RATE_PRESETS,
  MOTO_TAX_TIERS,
  calculatePropertyTaxItem,
  calculateVehicleTaxItem,
  createDefaultPropertyTaxItem,
  createDefaultVehicleTaxItem,
  type HouseTaxUsage,
  type LandTaxUsage,
  type PropertyTaxItem,
  type TaiwanOtherTaxesConfig,
  type VehicleTaxCategory,
  type VehicleTaxItem,
} from "@acc/core/tax";
import { fmt } from "@/lib/format";

interface LinkedBudgetInfo {
  id: string;
  name: string;
  annualAmountMinor: bigint;
  targetMonths: string | null;
}

interface PropertyTaxPanelProps {
  mode: "property" | "vehicle";
  targetYear: number;
  currency: string;
  config: TaiwanOtherTaxesConfig;
  onChange: (next: TaiwanOtherTaxesConfig) => void;
  linkedTaxBudgets?: {
    house: LinkedBudgetInfo | null;
    land: LinkedBudgetInfo | null;
    license: LinkedBudgetInfo | null;
    fuel: LinkedBudgetInfo | null;
  };
  onSyncBudget: (items: { kind: "house" | "land" | "license" | "fuel"; amountTwd: number }[]) => void;
  onSaveConfig: () => void;
  isSyncing: boolean;
  isSaving: boolean;
  actionMsg: string | null;
}

const VEHICLE_CATEGORY_OPTIONS: { id: VehicleTaxCategory; label: string; defaultTier: string }[] = [
  { id: "car_gas", label: "自用小客車（汽油）", defaultTier: "car_1800" },
  { id: "car_diesel", label: "自用小客車（柴油）", defaultTier: "car_1800" },
  { id: "car_ev", label: "純電動小客車（2030年底免牌照稅）", defaultTier: "ev_262" },
  { id: "moto_gas", label: "燃油機車／重機", defaultTier: "moto_125" },
  { id: "moto_ev", label: "電動機車（免牌照稅與燃料費）", defaultTier: "moto_50" },
];

export function PropertyAndVehicleTaxPanel({
  mode,
  targetYear,
  currency,
  config,
  onChange,
  linkedTaxBudgets,
  onSyncBudget,
  onSaveConfig,
  isSyncing,
  isSaving,
  actionMsg,
}: PropertyTaxPanelProps) {
  const properties = config.properties;
  const vehicles = config.vehicles;

  const updateProperty = (idx: number, patch: Partial<PropertyTaxItem>) => {
    onChange({
      ...config,
      properties: properties.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    });
  };

  const addProperty = () => {
    onChange({
      ...config,
      properties: [
        ...properties,
        { ...createDefaultPropertyTaxItem(properties.length + 1), id: `prop_${Date.now()}` },
      ],
    });
  };

  const removeProperty = (idx: number) => {
    onChange({
      ...config,
      properties: properties.filter((_, i) => i !== idx),
    });
  };

  const updateVehicle = (idx: number, patch: Partial<VehicleTaxItem>) => {
    onChange({
      ...config,
      vehicles: vehicles.map((v, i) => (i === idx ? { ...v, ...patch } : v)),
    });
  };

  const addVehicle = (category: VehicleTaxCategory = "car_gas") => {
    const opt = VEHICLE_CATEGORY_OPTIONS.find((o) => o.id === category) ?? VEHICLE_CATEGORY_OPTIONS[0]!;
    const base = createDefaultVehicleTaxItem(vehicles.length + 1);
    onChange({
      ...config,
      vehicles: [
        ...vehicles,
        {
          ...base,
          id: `veh_${Date.now()}`,
          name:
            category === "moto_gas" || category === "moto_ev"
              ? `通勤機車 ${vehicles.length + 1}`
              : `家用汽車 ${vehicles.length + 1}`,
          category,
          ccTierId: opt.defaultTier,
        },
      ],
    });
  };

  const removeVehicle = (idx: number) => {
    onChange({
      ...config,
      vehicles: vehicles.filter((_, i) => i !== idx),
    });
  };

  if (mode === "property") {
    const totalHouseTwd = properties.reduce((s, p) => s + calculatePropertyTaxItem(p).houseTaxTwd, 0);
    const totalLandTwd = properties.reduce((s, p) => s + calculatePropertyTaxItem(p).landTaxTwd, 0);
    const totalPropertyTwd = totalHouseTwd + totalLandTwd;

    return (
      <div className="tax-workbench-grid">
        {/* Left: Property Editors */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: "#f8fafc" }}>
                不動產持有稅試算（房屋稅 2.0・地價稅）
              </h2>
              <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                支援依「稅單現值／申報地價 × 稅率」計算，或直接填入實繳稅單金額，並同步至年度預算
              </div>
            </div>
            <button
              type="button"
              onClick={addProperty}
              className="btn ghost"
              style={{ fontSize: 12, padding: "5px 12px" }}
            >
              ＋ 新增房屋／土地
            </button>
          </div>

          {properties.length === 0 ? (
            <div className="ff3-card" style={{ padding: 24, margin: 0, textAlign: "center", color: "var(--muted)" }}>
              尚未新增任何不動產，點擊右上角「＋ 新增房屋／土地」開始試算。
            </div>
          ) : (
            properties.map((prop, idx) => {
              const calc = calculatePropertyTaxItem(prop);
              return (
                <section
                  key={prop.id}
                  className="ff3-card"
                  style={{
                    padding: "16px 18px",
                    margin: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 14,
                  }}
                >
                  {/* Property Header */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                    <input
                      type="text"
                      value={prop.name}
                      onChange={(e) => updateProperty(idx, { name: e.target.value })}
                      placeholder="不動產名稱（例如：自住住宅）"
                      style={{
                        fontSize: 14,
                        fontWeight: 800,
                        padding: "5px 10px",
                        borderRadius: 7,
                        background: "rgba(255,255,255,0.05)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "#f8fafc",
                        maxWidth: 260,
                      }}
                    />
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "#6ee7b7" }}>
                        年合計 ${calc.totalTwd.toLocaleString()}
                      </span>
                      {properties.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeProperty(idx)}
                          title="移除此筆不動產"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 24,
                            height: 24,
                            borderRadius: 5,
                            border: "none",
                            background: "transparent",
                            color: "var(--muted)",
                            cursor: "pointer",
                          }}
                        >
                          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                            <path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Two Sub-Cards: House Tax (May) & Land Value Tax (Nov) */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                      gap: 12,
                    }}
                  >
                    {/* House Tax (5月) */}
                    <div
                      style={{
                        padding: "12px 14px",
                        borderRadius: 8,
                        background: "rgba(0, 0, 0, 0.28)",
                        border: "1px solid rgba(255, 255, 255, 0.07)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                          房屋稅（每年 5 月開徵）
                        </span>
                        <div style={{ display: "inline-flex", gap: 4 }}>
                          {(["formula", "direct"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateProperty(idx, { houseMode: m })}
                              style={{
                                padding: "2px 8px",
                                borderRadius: 5,
                                fontSize: 10.5,
                                fontWeight: 700,
                                cursor: "pointer",
                                border:
                                  prop.houseMode === m
                                    ? "1px solid rgba(56,189,248,0.55)"
                                    : "1px solid rgba(255,255,255,0.1)",
                                background:
                                  prop.houseMode === m ? "rgba(56,189,248,0.18)" : "transparent",
                                color: prop.houseMode === m ? "#7dd3fc" : "var(--muted)",
                              }}
                            >
                              {m === "formula" ? "公式試算" : "直接填稅額"}
                            </button>
                          ))}
                        </div>
                      </div>

                      {prop.houseMode === "formula" ? (
                        <>
                          <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                            房屋評定現值（詳見房屋稅單「課稅現值」）
                            <div style={{ position: "relative" }}>
                              <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                              <input
                                type="number"
                                min={0}
                                value={prop.houseAssessedValueTwd || ""}
                                placeholder="例如 1200000"
                                onChange={(e) =>
                                  updateProperty(idx, {
                                    houseAssessedValueTwd: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{ width: "100%", padding: "5px 10px 5px 22px", fontFamily: "monospace", textAlign: "right" }}
                              />
                            </div>
                          </label>

                          <div style={{ display: "grid", gridTemplateColumns: "1fr 86px", gap: 8 }}>
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              使用類別（房屋稅 2.0）
                              <select
                                value={prop.houseUsage}
                                onChange={(e) => {
                                  const u = e.target.value as HouseTaxUsage;
                                  updateProperty(idx, {
                                    houseUsage: u,
                                    houseRatePct: HOUSE_TAX_RATE_PRESETS[u].ratePct,
                                  });
                                }}
                                style={{ padding: "5px 8px", fontSize: 11.5 }}
                              >
                                {(Object.keys(HOUSE_TAX_RATE_PRESETS) as HouseTaxUsage[]).map((k) => (
                                  <option key={k} value={k}>
                                    {HOUSE_TAX_RATE_PRESETS[k].label}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              稅率 (%)
                              <input
                                type="number"
                                min={0}
                                max={20}
                                step={0.1}
                                value={prop.houseRatePct}
                                onChange={(e) =>
                                  updateProperty(idx, {
                                    houseRatePct: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{ padding: "5px 8px", fontFamily: "monospace", textAlign: "right" }}
                              />
                            </label>
                          </div>
                          <div style={{ fontSize: 10.5, color: "var(--muted)" }}>
                            {HOUSE_TAX_RATE_PRESETS[prop.houseUsage].note}
                          </div>
                        </>
                      ) : (
                        <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span>全年房屋稅金額</span>
                            {linkedTaxBudgets?.house && idx === 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateProperty(idx, {
                                    houseDirectTwd: Math.round(
                                      Number(linkedTaxBudgets.house!.annualAmountMinor) / 100,
                                    ),
                                  })
                                }
                                style={{
                                  padding: "1px 6px",
                                  borderRadius: 4,
                                  fontSize: 10.5,
                                  cursor: "pointer",
                                  border: "1px solid rgba(245,158,11,0.4)",
                                  background: "rgba(245,158,11,0.14)",
                                  color: "#fcd34d",
                                  fontFamily: "monospace",
                                }}
                              >
                                帶入預算 {fmt(linkedTaxBudgets.house.annualAmountMinor, currency)}
                              </button>
                            )}
                          </div>
                          <div style={{ position: "relative" }}>
                            <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                            <input
                              type="number"
                              min={0}
                              value={prop.houseDirectTwd || ""}
                              placeholder="0"
                              onChange={(e) =>
                                updateProperty(idx, {
                                  houseDirectTwd: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              style={{ width: "100%", padding: "5px 10px 5px 22px", fontFamily: "monospace", textAlign: "right" }}
                            />
                          </div>
                        </label>
                      )}

                      <div
                        style={{
                          marginTop: "auto",
                          paddingTop: 6,
                          borderTop: "1px dashed rgba(255,255,255,0.08)",
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12,
                          fontFamily: "monospace",
                        }}
                      >
                        <span style={{ color: "var(--muted)" }}>預估房屋稅</span>
                        <strong style={{ color: "#fbbf24" }}>${calc.houseTaxTwd.toLocaleString()}</strong>
                      </div>
                    </div>

                    {/* Land Value Tax (11月) */}
                    <div
                      style={{
                        padding: "12px 14px",
                        borderRadius: 8,
                        background: "rgba(0, 0, 0, 0.28)",
                        border: "1px solid rgba(255, 255, 255, 0.07)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                          地價稅（每年 11 月開徵）
                        </span>
                        <div style={{ display: "inline-flex", gap: 4 }}>
                          {(["formula", "direct"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateProperty(idx, { landMode: m })}
                              style={{
                                padding: "2px 8px",
                                borderRadius: 5,
                                fontSize: 10.5,
                                fontWeight: 700,
                                cursor: "pointer",
                                border:
                                  prop.landMode === m
                                    ? "1px solid rgba(56,189,248,0.55)"
                                    : "1px solid rgba(255,255,255,0.1)",
                                background:
                                  prop.landMode === m ? "rgba(56,189,248,0.18)" : "transparent",
                                color: prop.landMode === m ? "#7dd3fc" : "var(--muted)",
                              }}
                            >
                              {m === "formula" ? "公式試算" : "直接填稅額"}
                            </button>
                          ))}
                        </div>
                      </div>

                      {prop.landMode === "formula" ? (
                        <>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              申報地價（元／㎡）
                              <input
                                type="number"
                                min={0}
                                value={prop.landUnitDeclaredTwd || ""}
                                placeholder="公告地價×80%"
                                onChange={(e) =>
                                  updateProperty(idx, {
                                    landUnitDeclaredTwd: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{ padding: "5px 8px", fontFamily: "monospace", textAlign: "right" }}
                              />
                            </label>
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              土地持分面積（㎡）
                              <input
                                type="number"
                                min={0}
                                step={0.01}
                                value={prop.landAreaSqm || ""}
                                placeholder="例如 25.5"
                                onChange={(e) =>
                                  updateProperty(idx, {
                                    landAreaSqm: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{ padding: "5px 8px", fontFamily: "monospace", textAlign: "right" }}
                              />
                            </label>
                          </div>

                          {!(prop.landUnitDeclaredTwd > 0 && prop.landAreaSqm > 0) && (
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              或直接填課稅地價總額（詳見地價稅單）
                              <div style={{ position: "relative" }}>
                                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={prop.landTaxableTotalTwd || ""}
                                  placeholder="例如 1250000"
                                  onChange={(e) =>
                                    updateProperty(idx, {
                                      landTaxableTotalTwd: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  style={{ width: "100%", padding: "5px 10px 5px 22px", fontFamily: "monospace", textAlign: "right" }}
                                />
                              </div>
                            </label>
                          )}

                          <div style={{ display: "grid", gridTemplateColumns: "1fr 86px", gap: 8 }}>
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              土地用途
                              <select
                                value={prop.landUsage}
                                onChange={(e) => {
                                  const u = e.target.value as LandTaxUsage;
                                  updateProperty(idx, {
                                    landUsage: u,
                                    landRatePct: LAND_TAX_RATE_PRESETS[u].ratePct,
                                  });
                                }}
                                style={{ padding: "5px 8px", fontSize: 11.5 }}
                              >
                                {(Object.keys(LAND_TAX_RATE_PRESETS) as LandTaxUsage[]).map((k) => (
                                  <option key={k} value={k}>
                                    {LAND_TAX_RATE_PRESETS[k].label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                              稅率 (%)
                              <input
                                type="number"
                                min={0}
                                max={10}
                                step={0.1}
                                value={prop.landRatePct}
                                onChange={(e) =>
                                  updateProperty(idx, {
                                    landRatePct: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{ padding: "5px 8px", fontFamily: "monospace", textAlign: "right" }}
                              />
                            </label>
                          </div>
                          <div style={{ fontSize: 10.5, color: "var(--muted)" }}>
                            課稅地價總額：${calc.landBaseTwd.toLocaleString()} · {LAND_TAX_RATE_PRESETS[prop.landUsage].note}
                          </div>
                        </>
                      ) : (
                        <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span>全年地價稅金額</span>
                            {linkedTaxBudgets?.land && idx === 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateProperty(idx, {
                                    landDirectTwd: Math.round(
                                      Number(linkedTaxBudgets.land!.annualAmountMinor) / 100,
                                    ),
                                  })
                                }
                                style={{
                                  padding: "1px 6px",
                                  borderRadius: 4,
                                  fontSize: 10.5,
                                  cursor: "pointer",
                                  border: "1px solid rgba(245,158,11,0.4)",
                                  background: "rgba(245,158,11,0.14)",
                                  color: "#fcd34d",
                                  fontFamily: "monospace",
                                }}
                              >
                                帶入預算 {fmt(linkedTaxBudgets.land.annualAmountMinor, currency)}
                              </button>
                            )}
                          </div>
                          <div style={{ position: "relative" }}>
                            <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                            <input
                              type="number"
                              min={0}
                              value={prop.landDirectTwd || ""}
                              placeholder="0"
                              onChange={(e) =>
                                updateProperty(idx, {
                                  landDirectTwd: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              style={{ width: "100%", padding: "5px 10px 5px 22px", fontFamily: "monospace", textAlign: "right" }}
                            />
                          </div>
                        </label>
                      )}

                      <div
                        style={{
                          marginTop: "auto",
                          paddingTop: 6,
                          borderTop: "1px dashed rgba(255,255,255,0.08)",
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12,
                          fontFamily: "monospace",
                        }}
                      >
                        <span style={{ color: "var(--muted)" }}>預估地價稅</span>
                        <strong style={{ color: "#34d399" }}>${calc.landTaxTwd.toLocaleString()}</strong>
                      </div>
                    </div>
                  </div>
                </section>
              );
            })
          )}
        </div>

        {/* Right: Sticky Property Summary & Budget Sync */}
        <aside className="tax-sticky-summary" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="ff3-card" style={{ padding: "18px 20px", margin: 0, border: "1px solid rgba(52, 211, 153, 0.32)" }}>
            <div style={{ fontSize: 12, color: "#6ee7b7", fontWeight: 700 }}>
              {targetYear} 年不動產持有稅合計
            </div>
            <div style={{ fontSize: 28, fontWeight: 900, fontFamily: "monospace", color: "#f8fafc", marginTop: 6 }}>
              ${totalPropertyTwd.toLocaleString()}
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                marginTop: 12,
                paddingTop: 10,
                borderTop: "1px solid rgba(255,255,255,0.08)",
                fontSize: 12,
                fontFamily: "monospace",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--muted)" }}>房屋稅（5 月開徵）</span>
                <strong style={{ color: "#fbbf24" }}>${totalHouseTwd.toLocaleString()}</strong>
              </div>
              {linkedTaxBudgets?.house && (
                <div style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "right", marginTop: -4 }}>
                  預算現值：{fmt(linkedTaxBudgets.house.annualAmountMinor, currency)}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--muted)" }}>地價稅（11 月開徵）</span>
                <strong style={{ color: "#34d399" }}>${totalLandTwd.toLocaleString()}</strong>
              </div>
              {linkedTaxBudgets?.land && (
                <div style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "right", marginTop: -4 }}>
                  預算現值：{fmt(linkedTaxBudgets.land.annualAmountMinor, currency)}
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="btn"
                disabled={isSyncing || isSaving || totalPropertyTwd <= 0}
                onClick={() => {
                  onSaveConfig();
                  onSyncBudget([
                    ...(totalHouseTwd > 0 ? [{ kind: "house" as const, amountTwd: totalHouseTwd }] : []),
                    ...(totalLandTwd > 0 ? [{ kind: "land" as const, amountTwd: totalLandTwd }] : []),
                  ]);
                }}
                style={{
                  width: "100%",
                  padding: "9px 12px",
                  fontSize: 12.5,
                  fontWeight: 800,
                  background: "rgba(16, 185, 129, 0.2)",
                  border: "1px solid rgba(52, 211, 153, 0.5)",
                  color: "#6ee7b7",
                }}
              >
                {isSyncing ? "同步中…" : `儲存並同步至 ${targetYear} 年 5 月／11 月預算`}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={isSaving}
                onClick={onSaveConfig}
                style={{ width: "100%", fontSize: 12, padding: "6px 10px" }}
              >
                {isSaving ? "儲存中…" : "僅儲存不動產稅設定"}
              </button>
              {actionMsg && (
                <div style={{ fontSize: 11.5, color: "#34d399", textAlign: "center" }}>✓ {actionMsg}</div>
              )}
            </div>
          </div>
        </aside>
      </div>
    );
  }

  // VEHICLE MODE (牌照稅 4月 + 燃料費 7月)
  const totalLicenseTwd = vehicles.reduce((s, v) => s + calculateVehicleTaxItem(v, targetYear).licenseTaxTwd, 0);
  const totalFuelTwd = vehicles.reduce((s, v) => s + calculateVehicleTaxItem(v, targetYear).fuelFeeTwd, 0);
  const totalVehicleTwd = totalLicenseTwd + totalFuelTwd;

  return (
    <div className="tax-workbench-grid">
      {/* Left: Vehicle List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: "#f8fafc" }}>
              汽機車牌照稅（4 月）＆燃料費（7 月）試算
            </h2>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
              內建台灣官方排氣量／馬力級距表；純電動車免徵牌照稅已延長至 2030 年底
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => addVehicle("car_gas")}
              className="btn ghost"
              style={{ fontSize: 12, padding: "5px 11px" }}
            >
              ＋ 新增汽車
            </button>
            <button
              type="button"
              onClick={() => addVehicle("moto_gas")}
              className="btn ghost"
              style={{ fontSize: 12, padding: "5px 11px" }}
            >
              ＋ 新增機車
            </button>
          </div>
        </div>

        {vehicles.length === 0 ? (
          <div className="ff3-card" style={{ padding: 28, margin: 0, textAlign: "center", color: "var(--muted)" }}>
            尚未新增任何車輛。點擊上方「＋ 新增汽車」或「＋ 新增機車」即可依排氣量自動帶出牌照稅與燃料費。
          </div>
        ) : (
          vehicles.map((veh, idx) => {
            const calc = calculateVehicleTaxItem(veh, targetYear);
            const tierOptions =
              veh.category === "car_gas" || veh.category === "car_diesel"
                ? CAR_TAX_TIERS.map((t) => ({ id: t.id, label: t.label }))
                : veh.category === "car_ev"
                  ? EV_CAR_HP_TIERS.map((t) => ({ id: t.id, label: t.label }))
                  : veh.category === "moto_gas"
                    ? MOTO_TAX_TIERS.map((t) => ({ id: t.id, label: t.label }))
                    : [];

            return (
              <section
                key={veh.id}
                className="ff3-card"
                style={{ padding: "14px 16px", margin: 0, display: "flex", flexDirection: "column", gap: 10 }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <input
                    type="text"
                    value={veh.name}
                    onChange={(e) => updateVehicle(idx, { name: e.target.value })}
                    placeholder="車輛名稱"
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      padding: "4px 9px",
                      borderRadius: 6,
                      background: "rgba(255,255,255,0.05)",
                      border: "1px solid rgba(255,255,255,0.12)",
                      color: "#f8fafc",
                      maxWidth: 220,
                    }}
                  />
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {calc.isEvExempt && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background: "rgba(16,185,129,0.16)",
                          color: "#6ee7b7",
                        }}
                      >
                        純電免徵牌照稅至 2030
                      </span>
                    )}
                    <span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "#7dd3fc" }}>
                      年合計 ${calc.totalTwd.toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeVehicle(idx)}
                      title="移除此車輛"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 24,
                        height: 24,
                        borderRadius: 5,
                        border: "none",
                        background: "transparent",
                        color: "var(--muted)",
                        cursor: "pointer",
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
                  <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                    車種與動力
                    <select
                      value={veh.category}
                      onChange={(e) => {
                        const cat = e.target.value as VehicleTaxCategory;
                        const opt = VEHICLE_CATEGORY_OPTIONS.find((o) => o.id === cat)!;
                        updateVehicle(idx, {
                          category: cat,
                          ccTierId: opt.defaultTier,
                          licenseTaxOverrideTwd: null,
                          fuelFeeOverrideTwd: null,
                        });
                      }}
                      style={{ padding: "5px 8px", fontSize: 12 }}
                    >
                      {VEHICLE_CATEGORY_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {tierOptions.length > 0 && (
                    <label style={{ fontSize: 11, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                      {veh.category === "car_ev" ? "馬力級距" : "排氣量級距"}
                      <select
                        value={veh.ccTierId}
                        onChange={(e) =>
                          updateVehicle(idx, {
                            ccTierId: e.target.value,
                            licenseTaxOverrideTwd: null,
                            fuelFeeOverrideTwd: null,
                          })
                        }
                        style={{ padding: "5px 8px", fontSize: 12 }}
                      >
                        {tierOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 7,
                    background: "rgba(0,0,0,0.26)",
                    fontSize: 12,
                    fontFamily: "monospace",
                  }}
                >
                  <span>
                    4 月使用牌照稅：<strong style={{ color: "#fbbf24" }}>${calc.licenseTaxTwd.toLocaleString()}</strong>
                  </span>
                  <span>
                    7 月燃料使用費：<strong style={{ color: "#7dd3fc" }}>${calc.fuelFeeTwd.toLocaleString()}</strong>
                  </span>
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* Right: Sticky Vehicle Summary & Budget Sync */}
      <aside className="tax-sticky-summary" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="ff3-card" style={{ padding: "18px 20px", margin: 0, border: "1px solid rgba(56, 189, 248, 0.35)" }}>
          <div style={{ fontSize: 12, color: "#7dd3fc", fontWeight: 700 }}>
            {targetYear} 年汽機車稅費合計
          </div>
          <div style={{ fontSize: 28, fontWeight: 900, fontFamily: "monospace", color: "#f8fafc", marginTop: 6 }}>
            ${totalVehicleTwd.toLocaleString()}
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              marginTop: 12,
              paddingTop: 10,
              borderTop: "1px solid rgba(255,255,255,0.08)",
              fontSize: 12,
              fontFamily: "monospace",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: "var(--muted)" }}>牌照稅（4 月開徵）</span>
              <strong style={{ color: "#fbbf24" }}>${totalLicenseTwd.toLocaleString()}</strong>
            </div>
            {linkedTaxBudgets?.license && (
              <div style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "right", marginTop: -4 }}>
                預算現值：{fmt(linkedTaxBudgets.license.annualAmountMinor, currency)}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: "var(--muted)" }}>燃料費（7 月開徵）</span>
              <strong style={{ color: "#7dd3fc" }}>${totalFuelTwd.toLocaleString()}</strong>
            </div>
            {linkedTaxBudgets?.fuel && (
              <div style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "right", marginTop: -4 }}>
                預算現值：{fmt(linkedTaxBudgets.fuel.annualAmountMinor, currency)}
              </div>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
            <button
              type="button"
              className="btn"
              disabled={isSyncing || isSaving || totalVehicleTwd <= 0}
              onClick={() => {
                onSaveConfig();
                onSyncBudget([
                  ...(totalLicenseTwd > 0 ? [{ kind: "license" as const, amountTwd: totalLicenseTwd }] : []),
                  ...(totalFuelTwd > 0 ? [{ kind: "fuel" as const, amountTwd: totalFuelTwd }] : []),
                ]);
              }}
              style={{
                width: "100%",
                padding: "9px 12px",
                fontSize: 12.5,
                fontWeight: 800,
                background: "rgba(56, 189, 248, 0.2)",
                border: "1px solid rgba(56, 189, 248, 0.5)",
                color: "#e0f2fe",
              }}
            >
              {isSyncing ? "同步中…" : `儲存並同步至 ${targetYear} 年 4 月／7 月預算`}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={isSaving}
              onClick={onSaveConfig}
              style={{ width: "100%", fontSize: 12, padding: "6px 10px" }}
            >
              {isSaving ? "儲存中…" : "僅儲存車輛稅設定"}
            </button>
            {actionMsg && (
              <div style={{ fontSize: 11.5, color: "#34d399", textAlign: "center" }}>✓ {actionMsg}</div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
