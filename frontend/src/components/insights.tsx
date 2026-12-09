import { Empty } from "./ui";
import type { Insight, VatThreshold } from "../lib/api";
import { formatMoney, toNumber } from "../lib/format";

export function Insights({ cards, onOpen, limit }:
  { cards: Insight[]; onOpen: (link: string) => void; limit?: number }) {
  const shown = limit ? cards.slice(0, limit) : cards;
  if (!shown.length) {
    return <div className="card__body"><Empty icon="✨" title="Nothing stands out right now"
                                              hint="Insights appear here as patterns show up in your invoices." /></div>;
  }
  return (
    <div className="insights">
      {shown.map((card, index) => (
        <div key={index}
             className={`insight insight--${card.kind}${card.link ? " insight--link" : ""}`}
             onClick={() => card.link && onOpen(card.link)}
             role={card.link ? "link" : undefined}>
          <span className="insight__dot" aria-hidden />
          <div className="flex-1">
            <div className="insight__title">{card.title}</div>
            {card.detail && <div className="insight__detail">{card.detail}</div>}
          </div>
          {card.link && <span className="muted" aria-hidden>→</span>}
        </div>
      ))}
    </div>
  );
}

/** Progress towards the Czech VAT registration threshold for the calendar year. */
export function VatThresholdCard({ data }: { data: VatThreshold }) {
  const threshold = toNumber(data.threshold_czk);
  const turnover = toNumber(data.turnover_czk);
  const projected = toNumber(data.projected_czk);
  const remaining = Math.max(threshold - turnover, 0);
  // Scale so the projection and the threshold both fit on the bar.
  const scale = Math.max(threshold, projected, turnover) * 1.05;
  const pct = (v: number) => `${Math.min((v / scale) * 100, 100)}%`;
  const tone = turnover >= threshold ? "var(--critical)" : data.used_pct >= 80 ? "var(--warning)" : "var(--accent)";

  return (
    <div className="card">
      <div className="card__head">
        <h3>VAT threshold {data.year}</h3>
        <span className="muted" style={{ fontSize: 12.5 }}>{data.used_pct} % used</span>
      </div>
      <div className="card__body">
        <div className="meter" title={`${formatMoney(turnover, "CZK", 0)} of ${formatMoney(threshold, "CZK", 0)}`}>
          <div className="meter__ghost" style={{ width: pct(projected), background: tone }} />
          <div className="meter__fill" style={{ width: pct(turnover), background: tone }} />
          <div className="meter__mark" style={{ left: pct(threshold) }} />
        </div>
        <div className="kv mt-16"><span className="kv__k">Invoiced this year</span>
          <span className="kv__v num">{formatMoney(turnover, "CZK", 0)}</span></div>
        <div className="kv"><span className="kv__k">Of which Czech clients</span>
          <span className="kv__v num">{formatMoney(data.domestic_czk, "CZK", 0)}</span></div>
        <div className="kv"><span className="kv__k">Headroom to {formatMoney(threshold, "CZK", 0)}</span>
          <span className="kv__v num">{formatMoney(remaining, "CZK", 0)}</span></div>
        <div className="kv"><span className="kv__k">Year-end at this pace</span>
          <span className="kv__v num">{formatMoney(projected, "CZK", 0)}</span></div>
        <div className="field__hint" style={{ marginTop: 10 }}>
          Czech VAT registration limit: 2 000 000 CZK per calendar year; above{" "}
          {formatMoney(data.immediate_threshold_czk, "CZK", 0)} you become a payer the next day.
          What counts as turnover can differ from invoiced revenue (e.g. some services billed abroad) —
          confirm with your accountant.
        </div>
      </div>
    </div>
  );
}
