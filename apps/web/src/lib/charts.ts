/**
 * Shared SVG chart geometry helpers and color palettes.
 */

/** Build a smooth cubic Bézier Sankey flow ribbon path between left (x0) and right (x1) vertical spans. */
export function sankeyRibbonPath(
  x0: number,
  y0Top: number,
  y0Bot: number,
  x1: number,
  y1Top: number,
  y1Bot: number,
): string {
  const mx = (x0 + x1) / 2;
  return [
    `M ${x0} ${y0Top}`,
    `C ${mx} ${y0Top}, ${mx} ${y1Top}, ${x1} ${y1Top}`,
    `L ${x1} ${y1Bot}`,
    `C ${mx} ${y1Bot}, ${mx} ${y0Bot}, ${x0} ${y0Bot}`,
    "Z",
  ].join(" ");
}

/** Build a clean horizontal step-line SVG path across equal-width month columns. */
export function buildHorizontalStepPath(
  values: ReadonlyArray<number>,
  padL: number,
  stepWidth: number,
  yOf: (v: number) => number,
): string {
  if (values.length === 0) return "";
  let d = `M ${padL.toFixed(1)} ${yOf(values[0]!).toFixed(1)}`;
  for (let i = 0; i < values.length; i += 1) {
    const y = yOf(values[i]!);
    if (i > 0) d += ` V ${y.toFixed(1)}`;
    d += ` H ${(padL + stepWidth * (i + 1)).toFixed(1)}`;
  }
  return d;
}

/** Compute human-friendly Y-axis grid ticks centered on 0 for cashflow charts. */
export function computeNiceYAxisTicks(maxV: number, minV: number, targetDivs = 4): number[] {
  const rawStep = Math.max(1, maxV / Math.max(1, targetDivs));
  const mag = 10 ** Math.floor(Math.log10(Math.max(1, rawStep)));
  const niceStep =
    rawStep / mag <= 1.5
      ? mag
      : rawStep / mag <= 3
        ? 2 * mag
        : rawStep / mag <= 7
          ? 5 * mag
          : 10 * mag;
  const ticks: number[] = [0];
  for (let v = niceStep; v <= maxV * 0.98; v += niceStep) {
    ticks.push(v);
  }
  if (minV < 0) {
    for (let v = -niceStep; v >= minV * 0.98; v -= niceStep) {
      ticks.unshift(v);
    }
  }
  return ticks;
}

/** High-contrast categorical palette used by monthly Sankey / hierarchy pie charts. */
export const SANKEY_CATEGORY_PALETTE = [
  "#51CF66", // Emerald Green (e.g. 其他)
  "#FF8787", // Soft Coral Pink (e.g. 利息支出)
  "#F06595", // Rose Pink (e.g. 育)
  "#9775FA", // Soft Violet (e.g. 樂)
  "#4DABF7", // Sky Blue (e.g. 食)
  "#FF922B", // Amber Orange (e.g. 衣)
  "#20C997", // Teal (e.g. 住)
  "#FCC419", // Warm Gold (e.g. 行)
  "#94D82D", // Lime
  "#63E6BE", // Mint
] as const;

/** Categorical palette used by annual report breakdown donuts and bar charts. */
export const REPORT_CATEGORY_PALETTE = [
  "#38bdf8",
  "#10b981",
  "#f59e0b",
  "#a855f7",
  "#f43f5e",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
  "#6366f1",
  "#f97316",
] as const;
