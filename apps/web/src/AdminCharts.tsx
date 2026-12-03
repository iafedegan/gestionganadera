import { useState } from "react";
import type { AdminCount } from "./lib/api";

/** Gráficos SVG sin dependencias para el panel de administración. */

export const PALETTE = [
  "#1f7a4d",
  "#2b6cb0",
  "#c98a16",
  "#6f55c4",
  "#c0453a",
  "#2a9d8f",
  "#8a6d3b",
  "#7d8a84",
];
const INK = "#1b2a22";
const SOFT = "#5b6b63";
const GRID = "#e3e9e4";

export const n = (v: number) => v.toLocaleString("es-CO");
export const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)} %` : "—");

/** Serie diaria: área con línea, rejilla, y valor al pasar el cursor. */
export function AreaChart({
  data,
  color = "#1f7a4d",
  height = 220,
}: { data: { day: string; value: number }[]; color?: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const pad = { l: 36, r: 12, t: 12, b: 26 };
  const max = Math.max(1, ...data.map((d) => d.value));
  const niceMax = max <= 4 ? max : Math.ceil(max / 4) * 4;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, data.length - 1);
  const y = (v: number) => pad.t + (1 - v / niceMax) * (height - pad.t - pad.b);
  const line = data
    .map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(niceMax * f));
  const total = data.reduce((s, d) => s + d.value, 0);
  const h = hover != null ? data[hover] : null;
  return (
    <div style={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        width="100%"
        role="img"
        aria-label={`Serie de 30 días, total ${total}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (data.length - 1));
          setHover(Math.min(data.length - 1, Math.max(0, i)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={pad.l - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill={SOFT}>
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          i % 5 === 0 || i === data.length - 1 ? (
            <text key={d.day} x={x(i)} y={height - 6} fontSize="11" textAnchor="middle" fill={SOFT}>
              {d.day.slice(8)}/{d.day.slice(5, 7)}
            </text>
          ) : null,
        )}
        <path d={area} fill={color} opacity="0.14" />
        <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
        {h && hover != null && (
          <>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={pad.t}
              y2={y(0)}
              stroke={color}
              strokeDasharray="3 3"
            />
            <circle
              cx={x(hover)}
              cy={y(h.value)}
              r="4.5"
              fill="#fff"
              stroke={color}
              strokeWidth="2"
            />
          </>
        )}
      </svg>
      {h && hover != null && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: `${(x(hover) / W) * 100}%`,
            transform: `translateX(${hover > data.length * 0.7 ? "-100%" : "0"})`,
            background: INK,
            color: "#fff",
            fontSize: 12,
            padding: "4px 8px",
            borderRadius: 6,
            pointerEvents: "none",
            whiteSpace: "nowrap",
          }}
        >
          {new Date(`${h.day}T12:00:00`).toLocaleDateString("es-CO", {
            day: "numeric",
            month: "short",
          })}
          : <b>{n(h.value)}</b>
        </div>
      )}
    </div>
  );
}

/** Barras horizontales ordenadas, con participación sobre el total. */
export function HBars({
  data,
  color = "#1f7a4d",
  max = 8,
  showShare = true,
  format = n,
  onPick,
}: {
  data: AdminCount[];
  color?: string;
  max?: number;
  showShare?: boolean;
  format?: (v: number) => string;
  onPick?(label: string): void;
}) {
  const rows = data.slice(0, max);
  const top = Math.max(1, ...rows.map((r) => r.value));
  const total = data.reduce((s, r) => s + r.value, 0);
  if (rows.length === 0) return <Empty />;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {rows.map((r) => (
        <button
          type="button"
          key={r.label}
          onClick={() => onPick?.(r.label)}
          style={{
            all: "unset",
            display: "grid",
            gridTemplateColumns: "minmax(90px, 34%) 1fr auto",
            gap: 10,
            alignItems: "center",
            cursor: onPick ? "pointer" : "default",
          }}
        >
          <span
            style={{
              fontSize: 13,
              color: INK,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={r.label}
          >
            {r.label}
          </span>
          <span style={{ background: "#eef3ef", borderRadius: 6, height: 14, overflow: "hidden" }}>
            <span
              style={{
                display: "block",
                height: "100%",
                width: `${(r.value / top) * 100}%`,
                background: color,
                borderRadius: 6,
              }}
            />
          </span>
          <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums", color: INK }}>
            <b>{format(r.value)}</b>
            {showShare && total > 0 && (
              <span style={{ color: SOFT }}> · {pct(r.value, total)}</span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Dona con leyenda. */
export function Donut({ data, size = 150 }: { data: AdminCount[]; size?: number }) {
  const rows = data.filter((d) => d.value > 0);
  const total = rows.reduce((s, r) => s + r.value, 0);
  if (total === 0) return <Empty />;
  const r = size / 2 - 14;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="Distribución"
      >
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {rows.map((d, i) => {
            const len = (d.value / total) * c;
            const el = (
              <circle
                key={d.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={PALETTE[i % PALETTE.length]}
                strokeWidth="22"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-acc}
              />
            );
            acc += len;
            return el;
          })}
        </g>
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dy="-0.1em"
          fontSize="20"
          fontWeight="700"
          fill={INK}
        >
          {n(total)}
        </text>
        <text x="50%" y="50%" textAnchor="middle" dy="1.3em" fontSize="11" fill={SOFT}>
          total
        </text>
      </svg>
      <ul
        style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, fontSize: 13 }}
      >
        {rows.map((d, i) => (
          <li key={d.label} style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                background: PALETTE[i % PALETTE.length],
              }}
            />
            <span>{d.label}</span>
            <b style={{ fontVariantNumeric: "tabular-nums" }}>{n(d.value)}</b>
            <span style={{ color: SOFT }}>{pct(d.value, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Embudo de activación con conversión entre pasos. */
export function Funnel({ steps }: { steps: AdminCount[] }) {
  const top = Math.max(1, steps[0]?.value ?? 1);
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {steps.map((s, i) => {
        const prev = i === 0 ? null : (steps[i - 1]?.value ?? 0);
        return (
          <div
            key={s.label}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(120px, 38%) 1fr",
              gap: 10,
              alignItems: "center",
            }}
          >
            <span style={{ fontSize: 13 }}>{s.label}</span>
            <span
              style={{
                position: "relative",
                background: "#eef3ef",
                borderRadius: 6,
                height: 26,
                overflow: "hidden",
              }}
            >
              <span
                style={{
                  display: "block",
                  height: "100%",
                  width: `${Math.max(2, (s.value / top) * 100)}%`,
                  background: `color-mix(in srgb, #1f7a4d ${100 - i * 11}%, #8fc4a5)`,
                  borderRadius: 6,
                }}
              />
              <span
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  padding: "0 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  color: "#0c3a26",
                  gap: 8,
                }}
              >
                {n(s.value)}
                <span style={{ fontWeight: 400, color: SOFT }}>
                  {pct(s.value, top)} del total
                  {prev != null && prev > 0 ? ` · ${pct(s.value, prev)} del paso anterior` : ""}
                </span>
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Mapa de puntos de las fincas (latitud/longitud), tamaño según animales. */
export function FarmMap({
  farms,
}: {
  farms: {
    name: string;
    organization: string;
    lat: number | null;
    lon: number | null;
    animals: number;
  }[];
}) {
  const pts = farms.filter((f) => f.lat != null && f.lon != null) as {
    name: string;
    organization: string;
    lat: number;
    lon: number;
    animals: number;
  }[];
  const [tip, setTip] = useState<number | null>(null);
  if (pts.length === 0) return <Empty text="Ninguna finca tiene ubicación todavía." />;
  const lats = pts.map((p) => p.lat);
  const lons = pts.map((p) => p.lon);
  const pad = 0.6;
  const minLat = Math.min(...lats) - pad;
  const maxLat = Math.max(...lats) + pad;
  const minLon = Math.min(...lons) - pad;
  const maxLon = Math.max(...lons) + pad;
  const W = 640;
  const H = 300;
  const x = (lon: number) => ((lon - minLon) / (maxLon - minLon)) * (W - 20) + 10;
  const y = (lat: number) => (1 - (lat - minLat) / (maxLat - minLat)) * (H - 20) + 10;
  const maxA = Math.max(1, ...pts.map((p) => p.animals));
  const t = tip != null ? pts[tip] : null;
  return (
    <div style={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label="Mapa de fincas"
        style={{ background: "#f1f6f2", borderRadius: 10 }}
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f}>
            <line x1={W * f} x2={W * f} y1={0} y2={H} stroke={GRID} />
            <line x1={0} x2={W} y1={H * f} y2={H * f} stroke={GRID} />
          </g>
        ))}
        {pts.map((p, i) => (
          <circle
            // biome-ignore lint/suspicious/noArrayIndexKey: puntos sin identificador propio
            key={i}
            cx={x(p.lon)}
            cy={y(p.lat)}
            r={5 + (p.animals / maxA) * 12}
            fill="#1f7a4d"
            fillOpacity="0.55"
            stroke="#0c4a30"
            onMouseEnter={() => setTip(i)}
            onMouseLeave={() => setTip(null)}
          />
        ))}
        <text x={8} y={H - 6} fontSize="11" fill={SOFT}>
          {minLat.toFixed(1)}°, {minLon.toFixed(1)}° — {maxLat.toFixed(1)}°, {maxLon.toFixed(1)}°
        </text>
      </svg>
      {t && (
        <div
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            background: INK,
            color: "#fff",
            fontSize: 12,
            padding: "6px 10px",
            borderRadius: 6,
          }}
        >
          <b>{t.name}</b> · {t.organization}
          <br />
          {n(t.animals)} animales
        </div>
      )}
    </div>
  );
}

export function Empty({ text = "Sin datos todavía." }: { text?: string }) {
  return <p style={{ color: SOFT, fontSize: 13, margin: 0 }}>{text}</p>;
}

/** Barra de salud 0–100 de una ganadería. */
export function Health({ value }: { value: number }) {
  const c = value >= 75 ? "#1f7a4d" : value >= 40 ? "#c98a16" : "#c0453a";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span
        style={{ width: 54, height: 8, background: "#eef3ef", borderRadius: 4, overflow: "hidden" }}
      >
        <span style={{ display: "block", width: `${value}%`, height: "100%", background: c }} />
      </span>
      <b style={{ fontSize: 12, color: c }}>{value}</b>
    </span>
  );
}
