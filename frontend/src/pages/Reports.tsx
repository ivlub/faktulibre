import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { Page } from "../App";
import { IconDownload } from "../components/Icons";
import { Delta, Empty, ErrorBox, Field, Loading, Stat, useAsync } from "../components/ui";
import { Legend, VizTooltip, axisProps, moneyAxisTick, usePalette } from "../components/charts";
import { api, download } from "../lib/api";
import { MONTHS_CS, formatDate, formatMoney, formatNumber, toNumber } from "../lib/format";

interface YearRow { year: number; revenue_czk: string; invoice_count: number; client_count: number; average_invoice_czk: string; change_pct: number | null }
interface MonthSeries { year: number; months: { month: number; revenue_czk: string; invoice_count: number }[]; total_czk: string }
interface ClientRow { client_name: string; contact_id: number | null; country_code: string; currencies: string[]; revenue_czk: string; invoice_count: number; last_invoice: string | null; share_pct: number }
interface CurrencyRow { currency: string; amount: string; amount_czk: string; invoice_count: number; share_pct: number }
interface RegionData { [key: string]: { revenue_czk: string; invoice_count: number } }
interface CompareData {
  a: { year: number; revenue_czk: string; invoice_count: number };
  b: { year: number; revenue_czk: string; invoice_count: number };
  revenue_delta_czk: string; revenue_change_pct: number | null;
  clients: { client_name: string; a_czk: string; b_czk: string; delta_czk: string; change_pct: number | null }[];
}

const TABS = [
  { key: "trends", label: "Trends" },
  { key: "compare", label: "Year comparison" },
  { key: "clients", label: "Clients" },
  { key: "receivables", label: "Receivables" },
];

export default function Reports() {
  const palette = usePalette();
  const navigate = useNavigate();
  const [tab, setTab] = useState("trends");

  const years = useAsync(() => api.get<number[]>("/api/invoices/years"), []);
  const yearly = useAsync(() => api.get<YearRow[]>("/api/reports/yearly"), []);

  const available = years.data || [];
  const latest = available[0];
  const previous = available[1];

  if (yearly.loading) return <Page title="Reports"><Loading /></Page>;
  if (yearly.error) return <Page title="Reports"><ErrorBox message={yearly.error} /></Page>;
  if (!available.length) {
    return (
      <Page title="Reports">
        <div className="card"><div className="card__body">
          <Empty icon="📊" title="Nothing to report yet"
                 hint="Import your historical invoices or issue a new one." />
        </div></div>
      </Page>
    );
  }

  return (
    <Page
      title="Reports"
      subtitle={`${available.length} year${available.length === 1 ? "" : "s"} of data · ${available[available.length - 1]}–${latest}`}
      actions={
        <div className="btn-row">
          <button className="btn" onClick={() => download("/api/exports/invoices.xlsx")}>
            <IconDownload /> Excel
          </button>
          <button className="btn" onClick={() => download("/api/exports/invoices.csv")}>
            <IconDownload /> CSV
          </button>
        </div>
      }
    >
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`tab${tab === t.key ? " active" : ""}`}
                  onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {tab === "trends" && <Trends yearly={yearly.data!} years={available} palette={palette} />}
      {tab === "compare" && <Compare years={available} defaultA={previous ?? latest} defaultB={latest} palette={palette} />}
      {tab === "clients" && <Clients years={available} palette={palette} navigate={navigate} />}
      {tab === "receivables" && <Receivables palette={palette} navigate={navigate} />}
    </Page>
  );
}

/* ------------------------------------------------------------------ */
function Trends({ yearly, years, palette }: { yearly: YearRow[]; years: number[]; palette: any }) {
  const [selected, setSelected] = useState<number[]>(years.slice(0, 3).reverse());
  const monthly = useAsync(
    () => api.get<MonthSeries[]>(`/api/reports/monthly?years=${selected.join(",")}`),
    [selected.join(",")]);
  const regions = useAsync(() => api.get<RegionData>("/api/reports/regions"), []);
  const currencies = useAsync(() => api.get<CurrencyRow[]>("/api/reports/currencies"), []);

  const yearChart = yearly.map((row) => ({ ...row, value: toNumber(row.revenue_czk) }));
  const monthChart = MONTHS_CS.map((label, index) => {
    const row: any = { month: label };
    for (const series of monthly.data || []) row[String(series.year)] = toNumber(series.months[index].revenue_czk);
    return row;
  });

  const total = yearly.reduce((sum, row) => sum + toNumber(row.revenue_czk), 0);
  const best = yearly.reduce((top, row) =>
    toNumber(row.revenue_czk) > toNumber(top.revenue_czk) ? row : top, yearly[0]);

  const regionLabels: Record<string, string> = {
    domestic: "Czech Republic", eu: "EU (reverse charge)", non_eu: "Outside the EU",
  };

  return (
    <>
      <div className="grid grid--stats mb-16">
        <Stat label="Lifetime revenue" value={formatMoney(total, "CZK", 0)}
              foot={<span className="muted">across {yearly.length} year{yearly.length === 1 ? "" : "s"}</span>} />
        <Stat label="Best year" value={best.year}
              foot={<span className="muted">{formatMoney(best.revenue_czk, "CZK", 0)}</span>} />
        <Stat label="Invoices issued"
              value={yearly.reduce((sum, row) => sum + row.invoice_count, 0)}
              foot={<span className="muted">
                avg {formatMoney(total / Math.max(yearly.reduce((s, r) => s + r.invoice_count, 0), 1), "CZK", 0)}
              </span>} />
        <Stat label={`Latest year (${yearly[yearly.length - 1].year})`}
              value={formatMoney(yearly[yearly.length - 1].revenue_czk, "CZK", 0)}
              foot={<Delta pct={yearly[yearly.length - 1].change_pct} />} />
      </div>

      <div className="card mb-16">
        <div className="card__head"><h3>Revenue by year</h3></div>
        <div className="chart-wrap" style={{ padding: "14px 10px 10px" }}>
          <ResponsiveContainer>
            <BarChart data={yearChart} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={palette.grid} vertical={false} />
              <XAxis dataKey="year" {...axisProps(palette.text3)} />
              <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={62} />
              <Tooltip content={<VizTooltip />} cursor={{ fill: palette.grid, opacity: 0.45 }} />
              <Bar dataKey="value" name="Revenue" fill={palette.series[0]} radius={[5, 5, 0, 0]} maxBarSize={64} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="table-wrap" style={{ borderTop: "1px solid var(--border)" }}>
          <table className="data">
            <thead>
              <tr>
                <th>Year</th><th className="right">Revenue</th><th className="right">Change</th>
                <th className="right">Invoices</th><th className="right">Clients</th><th className="right">Avg invoice</th>
              </tr>
            </thead>
            <tbody>
              {[...yearly].reverse().map((row) => (
                <tr key={row.year}>
                  <td style={{ fontWeight: 650 }}>{row.year}</td>
                  <td className="right num nowrap">{formatMoney(row.revenue_czk, "CZK", 0)}</td>
                  <td className="right"><Delta pct={row.change_pct} /></td>
                  <td className="right num">{row.invoice_count}</td>
                  <td className="right num">{row.client_count}</td>
                  <td className="right num nowrap">{formatMoney(row.average_invoice_czk, "CZK", 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card mb-16">
        <div className="card__head">
          <h3>Month by month</h3>
          <div className="btn-row">
            {years.slice(0, 6).map((year) => {
              const on = selected.includes(year);
              return (
                <button key={year} className={`btn btn--sm${on ? " btn--primary" : ""}`}
                  onClick={() => setSelected((current) =>
                    on ? current.filter((y) => y !== year) : [...current, year].sort())}>
                  {year}
                </button>
              );
            })}
          </div>
        </div>
        {monthly.loading ? <Loading /> : selected.length === 0 ? (
          <div className="card__body"><Empty icon="📅" title="Pick at least one year above" /></div>
        ) : (
          <>
            <Legend items={(monthly.data || []).map((series, index) => ({
              label: String(series.year), color: palette.series[index % 8],
            }))} />
            <div className="chart-wrap" style={{ padding: "0 10px 10px" }}>
              <ResponsiveContainer>
                <LineChart data={monthChart} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                  <CartesianGrid stroke={palette.grid} vertical={false} />
                  <XAxis dataKey="month" {...axisProps(palette.text3)} />
                  <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={62} />
                  <Tooltip content={<VizTooltip />} cursor={{ stroke: palette.text3, strokeWidth: 1 }} />
                  {(monthly.data || []).map((series, index) => (
                    <Line key={series.year} type="monotone" dataKey={String(series.year)}
                          name={String(series.year)} stroke={palette.series[index % 8]}
                          strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>

      <div className="grid grid--2">
        <div className="card">
          <div className="card__head"><h3>Where the revenue comes from</h3></div>
          <div className="card__body">
            {regions.loading ? <Loading /> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {Object.entries(regions.data || {}).map(([key, value], index) => {
                  const totalAll = Object.values(regions.data || {})
                    .reduce((sum, r) => sum + toNumber(r.revenue_czk), 0);
                  const pct = totalAll ? (toNumber(value.revenue_czk) / totalAll) * 100 : 0;
                  return (
                    <div key={key}>
                      <div className="flex justify-between gap-8" style={{ marginBottom: 5 }}>
                        <span style={{ fontWeight: 600 }}>{regionLabels[key]}</span>
                        <span className="num nowrap">{formatMoney(value.revenue_czk, "CZK", 0)}</span>
                      </div>
                      <div className="progress">
                        <div className="progress__bar" style={{
                          width: `${Math.max(pct, 0.8)}%`, background: palette.series[index % 8] }} />
                      </div>
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                        {pct.toFixed(1)}% · {value.invoice_count} invoice{value.invoice_count === 1 ? "" : "s"}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card__head"><h3>Currencies</h3></div>
          <div className="card__body card__body--flush">
            {currencies.loading ? <Loading /> : (
              <table className="data">
                <thead>
                  <tr>
                    <th>Currency</th><th className="right">Invoiced</th>
                    <th className="right">In CZK</th><th className="right">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {(currencies.data || []).map((row, index) => (
                    <tr key={row.currency}>
                      <td>
                        <span className="chart-legend__swatch"
                              style={{ background: palette.series[index % 8], display: "inline-block",
                                       marginRight: 7, verticalAlign: "middle" }} />
                        <b>{row.currency}</b>
                        <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>
                          {row.invoice_count}×
                        </span>
                      </td>
                      <td className="right num nowrap">{formatMoney(row.amount, row.currency, 0)}</td>
                      <td className="right num nowrap">{formatMoney(row.amount_czk, "CZK", 0)}</td>
                      <td className="right num">{row.share_pct} %</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
function Compare({ years, defaultA, defaultB, palette }:
  { years: number[]; defaultA: number; defaultB: number; palette: any }) {
  const [a, setA] = useState(defaultA);
  const [b, setB] = useState(defaultB);
  const { data, loading, error } = useAsync(
    () => api.get<CompareData>(`/api/reports/compare?year_a=${a}&year_b=${b}`), [a, b]);

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  const result = data!;

  const movers = result.clients.filter((row) => toNumber(row.delta_czk) !== 0);
  const gained = movers.filter((r) => toNumber(r.delta_czk) > 0).slice(0, 8);
  const lost = [...movers].filter((r) => toNumber(r.delta_czk) < 0).reverse().slice(0, 8);

  return (
    <>
      <div className="filters">
        <Field label="Baseline year">
          <select className="select" value={a} onChange={(e) => setA(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
        <Field label="Compared with">
          <select className="select" value={b} onChange={(e) => setB(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
      </div>

      <div className="grid grid--stats mb-16">
        <Stat label={`Revenue ${a}`} value={formatMoney(result.a.revenue_czk, "CZK", 0)}
              foot={<span className="muted">{result.a.invoice_count} invoices</span>}
              accent={palette.series[1]} />
        <Stat label={`Revenue ${b}`} value={formatMoney(result.b.revenue_czk, "CZK", 0)}
              foot={<span className="muted">{result.b.invoice_count} invoices</span>}
              accent={palette.series[0]} />
        <Stat label="Difference" value={formatMoney(result.revenue_delta_czk, "CZK", 0)}
              foot={<Delta pct={result.revenue_change_pct} />} />
        <Stat label="Clients moved" value={movers.length}
              foot={<span className="muted">{gained.length} up · {lost.length} down</span>} />
      </div>

      <div className="card mb-16">
        <div className="card__head"><h3>Revenue per client</h3></div>
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Client</th>
                  <th className="right">{a}</th>
                  <th className="right">{b}</th>
                  <th className="right">Difference</th>
                  <th className="right">Change</th>
                </tr>
              </thead>
              <tbody>
                {result.clients.map((row) => {
                  const delta = toNumber(row.delta_czk);
                  return (
                    <tr key={row.client_name}>
                      <td style={{ fontWeight: 600 }}>{row.client_name}</td>
                      <td className="right num nowrap muted">{formatMoney(row.a_czk, "CZK", 0)}</td>
                      <td className="right num nowrap">{formatMoney(row.b_czk, "CZK", 0)}</td>
                      <td className={`right num nowrap ${delta > 0 ? "text-good" : delta < 0 ? "text-bad" : "muted"}`}>
                        {delta > 0 ? "+" : ""}{formatMoney(delta, "CZK", 0)}
                      </td>
                      <td className="right"><Delta pct={row.change_pct} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
function Clients({ years, palette, navigate }: { years: number[]; palette: any; navigate: any }) {
  const [year, setYear] = useState<string>("");
  const { data, loading, error } = useAsync(
    () => api.get<ClientRow[]>(`/api/reports/clients?limit=50${year ? `&year=${year}` : ""}`), [year]);

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  const rows = data || [];
  const chart = rows.slice(0, 10).map((row) => ({ ...row, value: toNumber(row.revenue_czk) }));

  return (
    <>
      <div className="filters">
        <Field label="Year">
          <select className="select" value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">All time</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
      </div>

      <div className="card mb-16">
        <div className="card__head"><h3>Top clients by revenue</h3></div>
        <div className="chart-wrap" style={{ height: Math.max(chart.length * 38 + 30, 160), padding: "14px 10px 6px" }}>
          <ResponsiveContainer>
            <BarChart data={chart} layout="vertical" margin={{ top: 0, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={palette.grid} horizontal={false} />
              <XAxis type="number" {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} />
              <YAxis type="category" dataKey="client_name" width={160} {...axisProps(palette.text2)} />
              <Tooltip content={<VizTooltip />} cursor={{ fill: palette.grid, opacity: 0.45 }} />
              <Bar dataKey="value" name="Revenue" radius={[0, 4, 4, 0]} maxBarSize={22}>
                {chart.map((_, index) => (
                  <Cell key={index} fill={palette.series[index % 8]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Client</th><th>Country</th><th>Currencies</th>
                  <th className="right">Invoices</th><th className="right">Revenue</th>
                  <th className="right">Share</th><th>Last invoice</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.client_name} className={row.contact_id ? "clickable" : ""}
                      onClick={() => row.contact_id && navigate(`/invoices?contact_id=${row.contact_id}`)}>
                    <td style={{ fontWeight: 600 }}>{row.client_name}</td>
                    <td>{row.country_code || "—"}</td>
                    <td className="muted">{row.currencies.join(", ")}</td>
                    <td className="right num">{row.invoice_count}</td>
                    <td className="right num nowrap">{formatMoney(row.revenue_czk, "CZK", 0)}</td>
                    <td className="right num">{row.share_pct} %</td>
                    <td className="nowrap muted">{formatDate(row.last_invoice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
function Receivables({ palette, navigate }: { palette: any; navigate: any }) {
  const { data, loading, error } = useAsync(
    () => api.get<{ buckets: Record<string, string>; invoices: any[] }>("/api/reports/aging"), []);

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  const result = data!;

  const labels: Record<string, string> = {
    not_due: "Not due yet", d1_30: "1–30 days", d31_60: "31–60 days",
    d61_90: "61–90 days", d90_plus: "90+ days",
  };
  const colors = [palette.series[0], palette.warning, palette.series[1], palette.critical, palette.critical];
  const chart = Object.entries(result.buckets).map(([key, value], index) => ({
    bucket: labels[key], value: toNumber(value), fill: colors[index],
  }));
  const outstanding = chart.reduce((sum, row) => sum + row.value, 0);

  if (!result.invoices.length) {
    return (
      <div className="card"><div className="card__body">
        <Empty icon="✅" title="Nothing outstanding" hint="Every issued invoice has been paid." />
      </div></div>
    );
  }

  return (
    <>
      <div className="grid grid--stats mb-16">
        <Stat label="Outstanding total" value={formatMoney(outstanding, "CZK", 0)}
              foot={<span className="muted">{result.invoices.length} open invoice(s)</span>} />
        <Stat label="Overdue" value={formatMoney(outstanding - toNumber(result.buckets.not_due), "CZK", 0)}
              foot={<span className="muted">
                {result.invoices.filter((i) => i.days_overdue > 0).length} past due
              </span>} />
        <Stat label="Oldest debt"
              value={`${Math.max(...result.invoices.map((i) => i.days_overdue), 0)} days`}
              foot={<span className="muted">since the due date</span>} />
      </div>

      <div className="card mb-16">
        <div className="card__head"><h3>Ageing</h3></div>
        <div className="chart-wrap" style={{ height: 240, padding: "14px 10px 10px" }}>
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={palette.grid} vertical={false} />
              <XAxis dataKey="bucket" {...axisProps(palette.text3)} />
              <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={62} />
              <Tooltip content={<VizTooltip />} cursor={{ fill: palette.grid, opacity: 0.45 }} />
              <Bar dataKey="value" name="Outstanding" radius={[5, 5, 0, 0]} maxBarSize={70}>
                {chart.map((row, index) => <Cell key={index} fill={row.fill} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <div className="card__head"><h3>Open invoices</h3></div>
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Number</th><th>Client</th><th>Due</th>
                  <th className="right">Days overdue</th><th className="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {result.invoices.map((row) => (
                  <tr key={row.id} className="clickable" onClick={() => navigate(`/invoices/${row.id}`)}>
                    <td className="mono nowrap">{row.number}</td>
                    <td>{row.client_name}</td>
                    <td className="nowrap muted">{formatDate(row.due_date)}</td>
                    <td className={`right num ${row.days_overdue > 0 ? "text-bad" : "muted"}`}>
                      {row.days_overdue > 0 ? row.days_overdue : "—"}
                    </td>
                    <td className="right num nowrap">{formatMoney(row.total, row.currency, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
