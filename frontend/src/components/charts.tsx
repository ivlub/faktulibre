import { useEffect, useState } from "react";
import { formatCompact, formatMoney } from "../lib/format";

/** Resolve the palette's CSS custom properties to concrete colours.
 *  Recharts needs real values for its legend/tooltip, and the set must be
 *  re-read whenever the theme flips. */
export function usePalette() {
  const read = () => {
    const style = getComputedStyle(document.documentElement);
    const value = (name: string) => style.getPropertyValue(name).trim();
    return {
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => value(`--s${n}`)),
      grid: value("--grid"),
      text3: value("--text-3"),
      text2: value("--text-2"),
      accent: value("--accent"),
      good: value("--good"),
      critical: value("--critical"),
      warning: value("--warning"),
      surface: value("--surface"),
    };
  };

  const [palette, setPalette] = useState(read);

  useEffect(() => {
    const update = () => setPalette(read());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    return () => { observer.disconnect(); media.removeEventListener("change", update); };
  }, []);

  return palette;
}

export const axisProps = (color: string) => ({
  tick: { fill: color, fontSize: 11.5 },
  tickLine: false,
  axisLine: false,
});

/** Shared tooltip. Values are money in CZK unless a currency is given. */
export function VizTooltip({ active, payload, label, currency = "CZK", suffixLabel }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="viz-tooltip">
      <div className="viz-tooltip__label">{label}{suffixLabel ? ` ${suffixLabel}` : ""}</div>
      {payload.map((entry: any) => (
        <div className="viz-tooltip__row" key={entry.dataKey}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="chart-legend__swatch" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <b>{formatMoney(entry.value, currency, 0)}</b>
        </div>
      ))}
    </div>
  );
}

export function CountTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="viz-tooltip">
      <div className="viz-tooltip__label">{label}</div>
      {payload.map((entry: any) => (
        <div className="viz-tooltip__row" key={entry.dataKey}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="chart-legend__swatch" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <b>{entry.value}</b>
        </div>
      ))}
    </div>
  );
}

/** Identity is never carried by colour alone — every multi-series chart pairs
 *  its marks with this legend. */
export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="chart-legend">
      {items.map((item) => (
        <span className="chart-legend__item" key={item.label}>
          <span className="chart-legend__swatch" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export const moneyAxisTick = (value: number) => formatCompact(value);
