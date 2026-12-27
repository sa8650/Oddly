import { useMemo, useState } from "react";

export interface Point {
  t: number;
  yes: number | null;
  no: number | null;
}

export function PriceChart({ points, height = 220 }: { points: Point[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 800;
  const H = height;
  const pad = { l: 36, r: 8, t: 8, b: 22 };
  const data = points.filter((p) => p.yes !== null);
  const { path, pathNo, minT, maxT } = useMemo(() => {
    if (data.length === 0) return { path: "", pathNo: "", minT: 0, maxT: 0 };
    const minT = data[0].t;
    const maxT = data[data.length - 1].t === minT ? minT + 1 : data[data.length - 1].t;
    const span = Math.max(1, maxT - minT);
    const x = (t: number) => pad.l + ((t - minT) / span) * (W - pad.l - pad.r);
    const y = (p: number) => pad.t + (1 - p / 100) * (H - pad.t - pad.b);
    const yes = data.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.yes!).toFixed(1)}`).join(" ");
    const no = data.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.no ?? 100 - p.yes!).toFixed(1)}`).join(" ");
    return { path: yes, pathNo: no, minT, maxT };
  }, [data, H]);

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center text-base text-ink-2 border border-border rounded-xs" style={{ height }}>
        No trades in this range yet.
      </div>
    );
  }
  const yTicks = [0, 25, 50, 75, 100];
  const xFor = (t: number) => pad.l + ((t - minT) / Math.max(1, maxT - minT)) * (W - pad.l - pad.r);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestD = Infinity;
    data.forEach((p, i) => {
      const d = Math.abs(xFor(p.t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setHover(best);
  };
  const h = hover !== null ? data[hover] : null;
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`YES price chart, ${data.length} points. Latest ${data[data.length - 1].yes} cents.`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {yTicks.map((v) => {
          const y = pad.t + (1 - v / 100) * (H - pad.t - pad.b);
          return (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="#1F2125" strokeWidth={1} />
              <text x={pad.l - 6} y={y + 4} textAnchor="end" fontSize={11} fill="#6E737C">{v}¢</text>
            </g>
          );
        })}
        <path d={pathNo} fill="none" stroke="#F0605B" strokeWidth={1.5} opacity={0.6} />
        <path d={path} fill="none" stroke="#2DBE7E" strokeWidth={2} />
        {data.length === 1 && (
          <circle cx={W / 2} cy={pad.t + (1 - (data[0].yes ?? 0) / 100) * (H - pad.t - pad.b)} r={4} fill="#2DBE7E" />
        )}
        {h && (
          <g>
            <line x1={xFor(h.t)} x2={xFor(h.t)} y1={pad.t} y2={H - pad.b} stroke="#33363C" />
            <circle cx={xFor(h.t)} cy={pad.t + (1 - (h.yes ?? 0) / 100) * (H - pad.t - pad.b)} r={3.5} fill="#2DBE7E" />
          </g>
        )}
      </svg>
      <div className="flex justify-between text-xs text-ink-3 px-1 mt-1 tabular">
        <span>{new Date(minT).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        {h ? (
          <span className="text-ink-2">
            {new Date(h.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · <span className="text-yes">YES {h.yes}¢</span> · <span className="text-no">NO {h.no}¢</span>
          </span>
        ) : (
          <span />
        )}
        <span>{new Date(maxT).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
      </div>
    </div>
  );
}
