import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, LineChart, ResponsiveContainer,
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
interface ClientRow {
  client_name: string; contact_id: number | null; country_code: string; currencies: string[];
  revenue_czk: string; invoice_count: number; last_invoice: string | null; share_pct: number;
  average_invoice_czk: string; first_invoice?: string; days_since_last?: number;
  lifetime_czk?: string; lifetime_count?: number; cadence_days?: number | null;
  average_days_to_payment?: number | null; paid_late_count?: number; paid_count?: number;
  average_days_late?: number | null; outstanding_czk?: string; overdue_czk?: string;
  lifecycle?: string; yearly?: { year: number; revenue_czk: string }[];
}
interface CurrencyRow { currency: string; amount: string; amount_czk: string; invoice_count: number; share_pct: number }
interface RegionData { [key: string]: { revenue_czk: string; invoice_count: number } }
interface CompareData {
  a: { year: number; revenue_czk: string; invoice_count: number };
  b: { year: number; revenue_czk: string; invoice_count: number };
  revenue_delta_czk: string; revenue_change_pct: number | null;
  clients: { client_name: string; a_czk: string; b_czk: string; delta_czk: string; change_pct: number | null }[];
}

interface IncomeData {
  has_data: boolean; first_month: string; months_active: number;
  average_month_czk: string; median_month_czk: string;
  ttm_total_czk: string; ttm_average_czk: string; ttm_months: number; prev_ttm_total_czk: string; ttm_change_pct: number | null;
  ytd_total_czk: string; ytd_average_czk: string; ytd_last_year_czk: string; ytd_change_pct: number | null;
  year_projection_czk: string;
  best_month: { month: string; invoiced_czk: string }; worst_month: { month: string; invoiced_czk: string };
  empty_month_count: number;
  top_client: { client_name: string; share_pct: number } | null; clients_for_80_pct: number; ttm_client_count: number;
  on_time_pct: number | null; average_days_late: number | null; average_days_between_invoices: number | null;
  months: { month: string; invoiced_czk: string; received_czk: string; invoice_count: number; rolling_12m_czk: string; rolling_avg_czk: string }[];
  seasonality: { month: number; average_czk: string; samples: number }[];
}

const monthLabel = (key: string) => {
  const [y, m] = key.split("-");
  return `${MONTHS_CS[Number(m) - 1]} ${y}`;
};

const TABS = [
  { key: "income", label: "Income" },
  { key: "trends", label: "Trends" },
  { key: "compare", label: "Year comparison" },
  { key: "clients", label: "Clients" },
  { key: "receivables", label: "Receivables" },
];

export default function Reports() {
  const palette = usePalette();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get("tab")) ? params.get("tab")! : "income";
  const setTab = (key: string) => {
    const next = new URLSearchParams(params);
    next.set("tab", key);
    setParams(next, { replace: true });
  };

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

      {tab === "income" && <Income palette={palette} />}
      {tab === "trends" && <Trends yearly={yearly.data!} years={available} palette={palette} />}
      {tab === "compare" && <Compare years={available} defaultA={previous ?? latest} defaultB={latest} palette={palette} />}
      {tab === "clients" && <Clients years={available} palette={palette} navigate={navigate} />}
      {tab === "receivables" && <Receivables palette={palette} navigate={navigate} />}
    </Page>
  );
}

/* ------------------------------------------------------------------ */
const RANGES = [
  { key: 12, label: "12 months" }, { key: 24, label: "24 months" }, { key: 0, label: "All" },
];

function Income({ palette }: { palette: any }) {
  const { data, loading, error } = useAsync(() => api.get<IncomeData>("/api/reports/income"), []);
  const [range, setRange] = useState(24);

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  const d = data!;
  if (!d.has_data) {
    return <div className="card"><div className="card__body"><Empty icon="📊" title="No issued invoices yet" /></div></div>;
  }

  const year = new Date().getFullYear();
  const shown = range ? d.months.slice(-range) : d.months;
  const chart = shown.map((m) => ({
    label: monthLabel(m.month),
    invoiced: toNumber(m.invoiced_czk),
    received: toNumber(m.received_czk),
    average: Math.round(toNumber(m.rolling_avg_czk)),
  }));
  const season = d.seasonality.map((m) => ({ label: MONTHS_CS[m.month - 1], value: Math.round(toNumber(m.average_czk)) }));
  const avgAll = toNumber(d.average_month_czk);

  return (
    <>
      <div className="grid grid--stats mb-16">
        <Stat label="Avg per month (last 12 m)" value={formatMoney(d.ttm_average_czk, "CZK", 0)}
              foot={<><Delta pct={d.ttm_change_pct} /> <span className="muted">vs. 12 months before</span></>} />
        <Stat label="Avg per month (all time)" value={formatMoney(d.average_month_czk, "CZK", 0)}
              foot={<span className="muted">median {formatMoney(d.median_month_czk, "CZK", 0)} · {d.months_active} months</span>} />
        <Stat label={`${year} so far`} value={formatMoney(d.ytd_total_czk, "CZK", 0)}
              foot={<><Delta pct={d.ytd_change_pct} /> <span className="muted">vs. same period {year - 1}</span></>} />
        <Stat label={`${year} projected`} value={formatMoney(d.year_projection_czk, "CZK", 0)}
              foot={<span className="muted">at {formatMoney(d.ytd_average_czk, "CZK", 0)}/month this year</span>} />
      </div>

      <div className="grid grid--stats mb-16">
        <Stat label="Last 12 months total" value={formatMoney(d.ttm_total_czk, "CZK", 0)}
              foot={<span className="muted">previous 12: {formatMoney(d.prev_ttm_total_czk, "CZK", 0)}</span>} />
        <Stat label="Best month" value={formatMoney(d.best_month.invoiced_czk, "CZK", 0)}
              foot={<span className="muted">{monthLabel(d.best_month.month)}</span>} />
        <Stat label="Months without income" value={d.empty_month_count}
              foot={<span className="muted">of {d.months_active} since {monthLabel(d.first_month)}</span>} />
        <Stat label="Invoicing rhythm"
              value={d.average_days_between_invoices != null ? `${formatNumber(d.average_days_between_invoices, 0)} days` : "—"}
              foot={<span className="muted">average gap between invoices</span>} />
      </div>

      <div className="card mb-16">
        <div className="card__head">
          <h3>Monthly income</h3>
          <div className="btn-row">
            {RANGES.map((r) => (
              <button key={r.key} className={`btn btn--sm${range === r.key ? " btn--primary" : ""}`}
                      onClick={() => setRange(r.key)}>{r.label}</button>
            ))}
          </div>
        </div>
        <Legend items={[
          { label: "Invoiced", color: palette.series[0] },
          { label: "Received (by payment date)", color: palette.series[1] },
          { label: "12-month rolling average", color: palette.text2 },
        ]} />
        <div className="chart-wrap" style={{ padding: "0 10px 10px" }}>
          <ResponsiveContainer>
            <ComposedChart data={chart} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={palette.grid} vertical={false} />
              <XAxis dataKey="label" {...axisProps(palette.text3)} minTickGap={12} />
              <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={62} />
              <Tooltip content={<VizTooltip />} cursor={{ fill: palette.grid, opacity: 0.45 }} />
              <Bar dataKey="invoiced" name="Invoiced" fill={palette.series[0]} radius={[3, 3, 0, 0]} maxBarSize={18} />
              <Bar dataKey="received" name="Received" fill={palette.series[1]} radius={[3, 3, 0, 0]} maxBarSize={18} />
              <Line type="monotone" dataKey="average" name="Rolling avg" stroke={palette.text2}
                    strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid--2">
        <div className="card">
          <div className="card__head"><h3>Seasonality</h3><span className="muted">average per calendar month</span></div>
          <div className="chart-wrap" style={{ height: 240, padding: "14px 10px 10px" }}>
            <ResponsiveContainer>
              <BarChart data={season} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" {...axisProps(palette.text3)} />
                <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={62} />
                <Tooltip content={<VizTooltip />} cursor={{ fill: palette.grid, opacity: 0.45 }} />
                <Bar dataKey="value" name="Average" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {season.map((row, index) => (
                    <Cell key={index} fill={row.value >= avgAll ? palette.series[0] : palette.series[2]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card__head"><h3>Risk &amp; payment health</h3><span className="muted">last 12 months</span></div>
          <div className="card__body">
            <table className="data">
              <tbody>
                <tr><td>Biggest client</td>
                    <td className="right">{d.top_client ? <><b>{d.top_client.client_name}</b> · {d.top_client.share_pct} %</> : "—"}</td></tr>
                <tr><td>Clients making 80 % of income</td>
                    <td className="right num">{d.clients_for_80_pct} of {d.ttm_client_count}</td></tr>
                <tr><td>Paid on time</td>
                    <td className="right num">{d.on_time_pct != null ? `${d.on_time_pct} %` : "—"}</td></tr>
                <tr><td>Average delay when late</td>
                    <td className="right num">{d.average_days_late != null ? `${d.average_days_late} days` : "—"}</td></tr>
                <tr><td>Weakest month</td>
                    <td className="right num">{monthLabel(d.worst_month.month)} · {formatMoney(d.worst_month.invoiced_czk, "CZK", 0)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
function Trends({ yearly, years, palette }: { yearly: YearRow[]; years: number[]; palette: any }) {
  const [selected, setSelected] = useState<number[]>(years.slice(0, 3).reverse());
  const monthly = useAsync(
    () => api.get<MonthSeries[]>(`/api/reports/monthly?years=${selected.join(",")}`),
    [selected.join(",")]);
  const [splitYear, setSplitYear] = useState<string>("");
  const splitQuery = splitYear ? `?year=${splitYear}` : "";
  const regions = useAsync(() => api.get<RegionData>(`/api/reports/regions${splitQuery}`), [splitQuery]);
  const currencies = useAsync(() => api.get<CurrencyRow[]>(`/api/reports/currencies${splitQuery}`), [splitQuery]);
  const quarters = (monthly.data || []).map((series) => {
    const q = [0, 1, 2, 3].map((i) =>
      series.months.slice(i * 3, i * 3 + 3).reduce((sum, m) => sum + toNumber(m.revenue_czk), 0));
    return { year: series.year, q, total: q.reduce((a, b) => a + b, 0) };
  });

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

      {quarters.length > 0 && (
        <div className="card mb-16">
          <div className="card__head"><h3>By quarter</h3><span className="muted">for the years picked above</span></div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Year</th>
                  {["Q1", "Q2", "Q3", "Q4"].map((q) => <th key={q} className="right">{q}</th>)}
                  <th className="right">Total</th>
                </tr>
              </thead>
              <tbody>
                {quarters.map((row, index) => {
                  const prev = quarters.find((r) => r.year === row.year - 1);
                  return (
                    <tr key={row.year}>
                      <td style={{ fontWeight: 650 }}>
                        <span className="chart-legend__swatch" style={{ background: palette.series[index % 8],
                              display: "inline-block", marginRight: 7, verticalAlign: "middle" }} />
                        {row.year}
                      </td>
                      {row.q.map((value, i) => (
                        <td key={i} className="right num nowrap">
                          {value ? formatMoney(value, "CZK", 0) : <span className="muted">—</span>}
                          {prev && prev.q[i] > 0 && value > 0 && (
                            <div><Delta pct={((value - prev.q[i]) / prev.q[i]) * 100} /></div>
                          )}
                        </td>
                      ))}
                      <td className="right num nowrap" style={{ fontWeight: 650 }}>{formatMoney(row.total, "CZK", 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="filters">
        <Field label="Split for">
          <select className="select" value={splitYear} onChange={(e) => setSplitYear(e.target.value)}>
            <option value="">All time</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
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
const LIFECYCLE: Record<string, { label: string; hint: string }> = {
  new: { label: "New", hint: "First invoice in the last 6 months" },
  active: { label: "Active", hint: "Billed on their usual rhythm" },
  dormant: { label: "Quiet", hint: "Longer than twice their usual gap since the last invoice" },
  lost: { label: "Inactive", hint: "No invoice for over a year" },
  one_off: { label: "One-off", hint: "A single invoice so far" },
};

type ClientSort = "revenue" | "count" | "avg" | "last" | "pay" | "name";

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return <span className="muted">—</span>;
  const max = Math.max(...values, 1);
  const w = 64, h = 20;
  const points = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * (h - 2) - 1}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <polyline points={points} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

function Clients({ years, palette, navigate }: { years: number[]; palette: any; navigate: any }) {
  const [year, setYear] = useState<string>("");
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<string>("");
  const [sort, setSort] = useState<ClientSort>("revenue");
  const { data, loading, error } = useAsync(
    () => api.get<ClientRow[]>(`/api/reports/clients?limit=0${year ? `&year=${year}` : ""}`), [year]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = (data || []).filter((row) =>
      (!needle || row.client_name.toLowerCase().includes(needle)) && (!stage || row.lifecycle === stage));
    const key: Record<ClientSort, (r: ClientRow) => number | string> = {
      revenue: (r) => -toNumber(r.revenue_czk),
      count: (r) => -r.invoice_count,
      avg: (r) => -toNumber(r.average_invoice_czk),
      last: (r) => -(r.last_invoice ? new Date(r.last_invoice).getTime() : 0),
      pay: (r) => r.average_days_to_payment ?? 9999,
      name: (r) => r.client_name.toLowerCase(),
    };
    return [...filtered].sort((a, b) => {
      const x = key[sort](a), y = key[sort](b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }, [data, search, stage, sort]);

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  const all = data || [];
  const chart = [...all].slice(0, 10).map((row) => ({ ...row, value: toNumber(row.revenue_czk) }));
  const stages = Object.keys(LIFECYCLE).map((key) => ({
    key, count: all.filter((r) => r.lifecycle === key).length,
  })).filter((s) => s.count > 0);
  const total = all.reduce((sum, r) => sum + toNumber(r.revenue_czk), 0);
  const top3 = all.slice(0, 3).reduce((sum, r) => sum + toNumber(r.revenue_czk), 0);
  const outstanding = all.reduce((sum, r) => sum + toNumber(r.outstanding_czk), 0);
  const allYears = [...years].sort();

  const Sortable = ({ k, label, right }: { k: ClientSort; label: string; right?: boolean }) => (
    <th className={`sortable${right ? " right" : ""}${sort === k ? " sorted" : ""}`} onClick={() => setSort(k)}>
      {label}
    </th>
  );

  return (
    <>
      <div className="filters">
        <Field label="Year">
          <select className="select" value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">All time</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
        <Field label="Find a client" className="field--grow">
          <input className="input" value={search} placeholder="Client name…" onChange={(e) => setSearch(e.target.value)} />
        </Field>
      </div>

      <div className="grid grid--stats mb-16">
        <Stat label={`Clients ${year || "all time"}`} value={all.length}
              foot={<span className="muted">{stages.map((s) => `${s.count} ${LIFECYCLE[s.key].label.toLowerCase()}`).join(" · ")}</span>} />
        <Stat label="Top 3 clients' share" value={`${total ? Math.round((top3 / total) * 100) : 0} %`}
              foot={<span className="muted">of {formatMoney(total, "CZK", 0)}</span>} />
        <Stat label="Median client" value={formatMoney(median(all.map((r) => toNumber(r.revenue_czk))), "CZK", 0)}
              foot={<span className="muted">mean {formatMoney(all.length ? total / all.length : 0, "CZK", 0)}</span>} />
        <Stat label="Owed to you" value={formatMoney(outstanding, "CZK", 0)}
              foot={<span className="muted">across {all.filter((r) => toNumber(r.outstanding_czk) > 0).length} client(s)</span>} />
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

      <div className="chip-row mb-12">
        <span className="chip-row__label">Stage</span>
        <button className={`chip${!stage ? " chip--on" : ""}`} onClick={() => setStage("")}>All</button>
        {stages.map((s) => (
          <button key={s.key} title={LIFECYCLE[s.key].hint}
                  className={`chip${stage === s.key ? " chip--on" : ""}`}
                  onClick={() => setStage(stage === s.key ? "" : s.key)}>
            {LIFECYCLE[s.key].label} <span className="muted">{s.count}</span>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <Sortable k="name" label="Client" />
                  <th>Stage</th>
                  <Sortable k="count" label="Invoices" right />
                  <Sortable k="revenue" label="Revenue" right />
                  <th className="right">Share</th>
                  <Sortable k="avg" label="Avg invoice" right />
                  <th>Trend</th>
                  <Sortable k="pay" label="Pays in" right />
                  <th className="right">Rhythm</th>
                  <Sortable k="last" label="Last invoice" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const byYear = new Map((row.yearly || []).map((y) => [y.year, toNumber(y.revenue_czk)]));
                  const spark = allYears.map((y) => byYear.get(y) || 0);
                  return (
                    <tr key={row.client_name} className={row.contact_id ? "clickable" : ""}
                        title={row.contact_id ? "Show this client's invoices" : undefined}
                        onClick={() => row.contact_id && navigate(`/invoices?contact_id=${row.contact_id}`)}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{row.client_name}</div>
                        <div className="cell-hint">
                          {[row.country_code, row.currencies.join(", ")].filter(Boolean).join(" · ")}
                          {row.first_invoice && ` · since ${formatDate(row.first_invoice)}`}
                        </div>
                      </td>
                      <td>
                        {row.lifecycle && (
                          <span className={`badge lifecycle lifecycle--${row.lifecycle}`} title={LIFECYCLE[row.lifecycle]?.hint}>
                            {LIFECYCLE[row.lifecycle]?.label || row.lifecycle}
                          </span>
                        )}
                      </td>
                      <td className="right num">{row.invoice_count}</td>
                      <td className="right num nowrap">
                        {formatMoney(row.revenue_czk, "CZK", 0)}
                        {toNumber(row.overdue_czk) > 0 && (
                          <div className="cell-hint text-bad">{formatMoney(row.overdue_czk, "CZK", 0)} overdue</div>
                        )}
                      </td>
                      <td className="right num">{row.share_pct} %</td>
                      <td className="right num nowrap">{formatMoney(row.average_invoice_czk, "CZK", 0)}</td>
                      <td><Spark values={spark} color={palette.series[0]} /></td>
                      <td className="right num nowrap">
                        {row.average_days_to_payment != null ? `${row.average_days_to_payment} d` : "—"}
                        {(row.paid_late_count || 0) > 0 && (
                          <div className={`cell-hint${(row.average_days_late || 0) >= 7 ? " text-bad" : ""}`}>
                            {row.paid_late_count}× late, ~{Math.round(row.average_days_late || 0)} d
                          </div>
                        )}
                      </td>
                      <td className="right num nowrap muted">{row.cadence_days ? `every ~${row.cadence_days} d` : "—"}</td>
                      <td className="nowrap">
                        <div className="muted">{formatDate(row.last_invoice)}</div>
                        {row.days_since_last != null && <div className="cell-hint">{row.days_since_last} days ago</div>}
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr><td colSpan={10}><Empty icon="🔎" title="No clients match" /></td></tr>
                )}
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
