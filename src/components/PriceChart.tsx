import { useMemo } from "react";

interface Point { t: number; yes: number; no: number }

export function PriceChart({ points, height = 180 }: { points: Point[]; height?: number }) {
  const width = 600;
  const padding = 12;

  const parsed = useMemo(() => {
    const pts = (points || []).map((p) => ({ t: Number(p.t), yes: Number(p.yes), no: Number(p.no) })).filter((p) => p.t > 0);
    if (pts.length === 0) return null;
    const ts = pts.map((p) => p.t);
    const minT = Math.min(...ts);
    const maxT = Math.max(...ts);
    const rangeT = Math.max(1, maxT - minT);
    const maxV = 10000;
    const minV = 0;
    const xs = pts.map((p) => padding + ((p.t - minT) / rangeT) * (width - padding * 2));
    const scaleY = (v: number) => height - padding - ((v - minV) / (maxV - minV)) * (height - padding * 2);
    const yesPath = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xs[i].toFixed(1)} ${scaleY(p.yes).toFixed(1)}`).join(" ");
    const noPath = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xs[i].toFixed(1)} ${scaleY(p.no).toFixed(1)}`).join(" ");
    const areaYes = `${yesPath} L ${xs[xs.length - 1].toFixed(1)} ${height - padding} L ${xs[0].toFixed(1)} ${height - padding} Z`;
    const areaNo = `${noPath} L ${xs[xs.length - 1].toFixed(1)} ${height - padding} L ${xs[0].toFixed(1)} ${height - padding} Z`;
    return { pts, xs, yesPath, noPath, areaYes, areaNo, scaleY, minT, maxT, minV, maxV };
  }, [points]);

  if (!parsed) {
    return <div className="flex h-[180px] items-center justify-center rounded-xl border border-border bg-bg-inset text-sm text-muted-foreground">No price history yet</div>;
  }

  return (
    <div className="relative rounded-xl border border-border bg-bg-inset p-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="yesGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--yes))" stopOpacity="0.35" />
            <stop offset="100%" stopColor="hsl(var(--yes))" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="noGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--no))" stopOpacity="0.3" />
            <stop offset="100%" stopColor="hsl(var(--no))" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* 25/50/75 grid lines */}
        {[2500, 5000, 7500].map((v) => (
          <line key={v} x1={padding} x2={width - padding} y1={parsed.scaleY(v)} y2={parsed.scaleY(v)} stroke="hsl(var(--border))" strokeOpacity="0.6" strokeDasharray="3 4" />
        ))}

        <path d={parsed.areaYes} fill="url(#yesGrad)" />
        <path d={parsed.areaNo} fill="url(#noGrad)" />
        <path d={parsed.yesPath} fill="none" stroke="hsl(var(--yes))" strokeWidth="2.5" strokeLinecap="round" />
        <path d={parsed.noPath} fill="none" stroke="hsl(var(--no))" strokeWidth="2.5" strokeLinecap="round" />

        {/* latest dot */}
        {parsed.pts.length > 0 && (
          <circle cx={parsed.xs[parsed.pts.length - 1]} cy={parsed.scaleY(parsed.pts[parsed.pts.length - 1].yes)} r="4" fill="hsl(var(--yes))" stroke="hsl(var(--bg))" strokeWidth="2" />
        )}
      </svg>
      <div className="mt-1 flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        <span>{new Date(parsed.minT * 1000).toLocaleDateString()}</span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-yes" />YES</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-no" />NO</span>
        </span>
        <span>{new Date(parsed.maxT * 1000).toLocaleDateString()}</span>
      </div>
    </div>
  );
}
