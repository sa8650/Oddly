import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "../lib/theme";

export interface Point {
  t: number;
  yes: number | null;
  no: number | null;
}

export type RangeKey = "1H" | "6H" | "1D" | "1W" | "1M" | "ALL";

function useChartColors() {
  const { resolved } = useTheme();
  return useMemo(
    () =>
      resolved === "light"
        ? {
            yes: "#0B7A4A",
            no: "#C6332F",
            grid: "#DCDFE4",
            axis: "#606773",
            cursor: "#969DA5",
            tooltipBg: "#FFFFFF",
            tooltipBorder: "#DCDFE4",
            tooltipText: "#111316",
          }
        : {
            yes: "#2DBE7E",
            no: "#F0605B",
            grid: "#1F2125",
            axis: "#8B8F98",
            cursor: "#33363C",
            tooltipBg: "#141416",
            tooltipBorder: "#33363C",
            tooltipText: "#F5F6F8",
          },
    [resolved]
  );
}

function formatTick(t: number, range: RangeKey): string {
  const d = new Date(t);
  if (range === "1H" || range === "6H" || range === "1D") {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  if (range === "ALL") {
    return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatTooltipTime(t: number): string {
  return new Date(t).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function PriceChart({ points, range = "1D", height = 260 }: { points: Point[]; range?: RangeKey; height?: number }) {
  const colors = useChartColors();
  const [showYes, setShowYes] = useState(true);
  const [showNo, setShowNo] = useState(true);
  const data = useMemo(
    () =>
      points
        .filter((p) => p.yes !== null)
        .map((p) => ({ t: p.t, yes: p.yes as number, no: p.no ?? 100 - (p.yes as number) }))
        .sort((a, b) => a.t - b.t),
    [points]
  );

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 border border-border rounded-xs text-center px-4" style={{ height }} role="status">
        <p className="text-base text-ink-2">No trades in this range yet.</p>
        <p className="text-xs text-ink-3">The chart draws only executed trades — nothing is estimated.</p>
      </div>
    );
  }

  const first = data[0];
  const last = data[data.length - 1];
  const padMs = range === "ALL" ? 86400000 : 3600000;
  const domainT: [number, number] =
    first.t === last.t ? [first.t - padMs, last.t + padMs] : [first.t, last.t];

  return (
    <div>
      <div className="flex items-center gap-4 pb-1 text-sm">
        <button
          type="button"
          aria-pressed={showYes}
          onClick={() => setShowYes((v) => !v)}
          className={`inline-flex items-center gap-1.5 ${showYes ? "text-ink" : "text-ink-3"}`}
        >
          <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: colors.yes }} aria-hidden />
          YES <span className="tabular font-medium">{last.yes}¢</span>
        </button>
        <button
          type="button"
          aria-pressed={showNo}
          onClick={() => setShowNo((v) => !v)}
          className={`inline-flex items-center gap-1.5 ${showNo ? "text-ink" : "text-ink-3"}`}
        >
          <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: colors.no }} aria-hidden />
          NO <span className="tabular font-medium">{last.no}¢</span>
        </button>
        <span className="ml-auto text-xs text-ink-3 tabular hidden sm:inline">
          Last trade {formatTooltipTime(last.t)}
        </span>
      </div>
      <div style={{ height }} role="img" aria-label={`YES price chart, ${data.length} trades. Latest YES price ${last.yes} cents at ${formatTooltipTime(last.t)}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={colors.grid} strokeDasharray="0" vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              domain={domainT}
              tickCount={6}
              tickFormatter={(t: number) => formatTick(t, range)}
              tick={{ fill: colors.axis, fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: colors.grid }}
              minTickGap={24}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v: number) => `${v}¢`}
              tick={{ fill: colors.axis, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              orientation="right"
              width={42}
            />
            <Tooltip
              cursor={{ stroke: colors.cursor, strokeWidth: 1 }}
              content={({ active, payload }: any) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as { t: number; yes: number; no: number };
                return (
                  <div
                    className="rounded-xs border px-2.5 py-1.5 text-sm shadow-lg"
                    style={{ background: colors.tooltipBg, borderColor: colors.tooltipBorder, color: colors.tooltipText }}
                  >
                    <div className="tabular">{formatTooltipTime(p.t)}</div>
                    <div className="tabular">
                      <span style={{ color: colors.yes }} className="font-medium">YES {p.yes}¢</span>
                      {" · "}
                      <span style={{ color: colors.no }} className="font-medium">NO {p.no}¢</span>
                    </div>
                  </div>
                );
              }}
            />
            <ReferenceLine y={50} stroke={colors.grid} strokeDasharray="4 4" />
            {showNo && (
              <Area
                type="stepAfter"
                dataKey="no"
                name="NO"
                stroke={colors.no}
                strokeWidth={1.5}
                strokeDasharray="5 3"
                fill="none"
                dot={false}
                activeDot={{ r: 3, strokeWidth: 0 }}
                isAnimationActive={false}
              />
            )}
            {showYes && (
              <Area
                type="stepAfter"
                dataKey="yes"
                name="YES"
                stroke={colors.yes}
                strokeWidth={2}
                fill={colors.yes}
                fillOpacity={0.1}
                dot={data.length <= 2 ? { r: 3.5, fill: colors.yes, strokeWidth: 0 } : false}
                activeDot={{ r: 4, fill: colors.yes, strokeWidth: 2, stroke: colors.tooltipBg }}
                isAnimationActive={false}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {data.length === 1 && (
        <p className="text-xs text-ink-3 pt-1">Only one executed trade in this range so far.</p>
      )}
    </div>
  );
}
