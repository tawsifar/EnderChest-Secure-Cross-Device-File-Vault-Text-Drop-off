// Server-rendered SVG charts for the admin dashboard. No chart library needed.
// Colors validated (dataviz validator, dark surface #131a26): teal #0d9488, violet #8b5cf6.

export const SERIES = { teal: '#0d9488', violet: '#8b5cf6' } as const;

export function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="panel rounded-lg p-4">
      <p className="font-mono text-[11px] tracking-wide text-slate-400 uppercase">{label}</p>
      <p className="mt-1 font-pixel text-2xl text-white">{value}</p>
      {hint && <p className="mt-0.5 font-mono text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

interface Point {
  label: string;
  value: number;
}

/** Single-series column chart. Every bar carries a native hover tooltip; the title names the series. */
export function BarChart({
  title,
  data,
  color = SERIES.teal,
  format = (n) => n.toLocaleString(),
  height = 160,
}: {
  title: string;
  data: Point[];
  color?: string;
  format?: (n: number) => string;
  height?: number;
}) {
  const W = 640;
  const H = height;
  const pad = { top: 12, right: 8, bottom: 22, left: 44 };
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = niceMax(max);
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.max(2, slot - 2); // 2px surface gap between bars
  const y = (v: number) => pad.top + innerH - (v / nice) * innerH;
  const ticks = [0, nice / 2, nice];
  const labelEvery = Math.ceil(data.length / 6);
  const total = data.reduce((s, d) => s + d.value, 0);

  return (
    <figure className="panel rounded-lg p-4">
      <figcaption className="mb-2 flex items-baseline justify-between gap-2">
        <span className="font-mono text-sm text-white">{title}</span>
        <span className="font-mono text-xs text-slate-400">Total {format(total)}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title}, total ${format(total)}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={W - pad.right} y1={y(t)} y2={y(t)} stroke="rgb(255 255 255 / 0.07)" strokeWidth={1} />
            <text x={pad.left - 6} y={y(t) + 3} textAnchor="end" className="fill-slate-500 font-mono" fontSize={10}>
              {format(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.left + i * slot + 1;
          const h = Math.max(0, y(0) - y(d.value));
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={d.label}>
              {/* Hit target is the full column, larger than the mark */}
              <rect x={pad.left + i * slot} y={pad.top} width={slot} height={innerH} fill="transparent">
                <title>{`${d.label}: ${format(d.value)}`}</title>
              </rect>
              {h > 0 && (
                <path
                  d={`M${x},${y(0)} V${y(d.value) + r} Q${x},${y(d.value)} ${x + r},${y(d.value)} H${x + barW - r} Q${x + barW},${y(d.value)} ${x + barW},${y(d.value) + r} V${y(0)} Z`}
                  fill={color}
                  pointerEvents="none"
                />
              )}
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="fill-slate-500 font-mono" fontSize={10}>
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.left} x2={W - pad.right} y1={y(0)} y2={y(0)} stroke="rgb(255 255 255 / 0.2)" strokeWidth={1} />
      </svg>
    </figure>
  );
}

/** Ranked horizontal bars with direct labels; doubles as its own table. */
export function BarList({
  title,
  rows,
  color = SERIES.teal,
  format = (n) => n.toLocaleString(),
}: {
  title: string;
  rows: { label: string; value: number; sub?: string }[];
  color?: string;
  format?: (n: number) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="panel rounded-lg p-4">
      <h3 className="mb-3 font-mono text-sm text-white">{title}</h3>
      {rows.length === 0 ? (
        <p className="font-mono text-xs text-slate-500">No data yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.label} title={`${r.label}: ${format(r.value)}${r.sub ? ` · ${r.sub}` : ''}`}>
              <div className="mb-1 flex justify-between gap-2 font-mono text-xs">
                <span className="truncate text-slate-200">{r.label}</span>
                <span className="shrink-0 text-slate-400">
                  {format(r.value)}
                  {r.sub && <span className="text-slate-500"> · {r.sub}</span>}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/5">
                <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: color }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function niceMax(v: number) {
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

export function bytes(n: number) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
