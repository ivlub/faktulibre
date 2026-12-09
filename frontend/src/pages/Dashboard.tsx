import { Link, useNavigate } from "react-router-dom";
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Page } from "../App";
import { IconPlus } from "../components/Icons";
import { Delta, Empty, ErrorBox, Loading, Stat, StatusBadge, useAsync } from "../components/ui";
import { Legend, VizTooltip, axisProps, moneyAxisTick, usePalette } from "../components/charts";
import { api, InsightsData, InvoiceListRow } from "../lib/api";
import { Insights, VatThresholdCard } from "../components/insights";
import { MONTHS_CS, formatDate, formatMoney, statusOf, toNumber } from "../lib/format";

interface Overview {
  year: number | null; revenue_czk: string; paid_czk: string; outstanding_czk: string;
  overdue_czk: string; overdue_count: number; invoice_count: number; client_count: number;
  average_invoice_czk: string; average_days_to_payment: number | null;
  previous_revenue_czk: string; revenue_change_pct: number | null; largest_invoice_czk: string;
}
interface MonthSeries { year: number; months: { month: number; revenue_czk: string; invoice_count: number }[]; total_czk: string }
interface ClientRow { client_name: string; revenue_czk: string; invoice_count: number; share_pct: number; contact_id: number | null }

export default function Dashboard() {
  const navigate = useNavigate();
  const palette = usePalette();
  const currentYear = new Date().getFullYear();

  const years = useAsync(() => api.get<number[]>("/api/invoices/years"), []);
  const overview = useAsync(() => api.get<Overview>(`/api/reports/overview?year=${currentYear}`), []);
  const monthly = useAsync(
    () => api.get<MonthSeries[]>(`/api/reports/monthly?years=${currentYear - 1},${currentYear}`), []);
  const recent = useAsync(() => api.get<InvoiceListRow[]>("/api/invoices?limit=8"), []);
  const clients = useAsync(() => api.get<ClientRow[]>(`/api/reports/clients?year=${currentYear}&limit=5`), []);
  const insights = useAsync(() => api.get<InsightsData>("/api/reports/insights"), []);

  if (overview.loading) return <Page title="Dashboard"><Loading /></Page>;
  if (overview.error) return <Page title="Dashboard"><ErrorBox message={overview.error} /></Page>;

  const stats = overview.data!;
  const hasAnyData = (years.data?.length ?? 0) > 0;

  const previousYear = monthly.data?.find((s) => s.year === currentYear - 1);
  const thisYear = monthly.data?.find((s) => s.year === currentYear);
  const chartData = MONTHS_CS.map((label, index) => ({
    month: label,
    previous: toNumber(previousYear?.months[index]?.revenue_czk),
    current: toNumber(thisYear?.months[index]?.revenue_czk),
  }));
  const chartHasValues = chartData.some((row) => row.previous > 0 || row.current > 0);

  return (
    <Page
      title="Dashboard"
      subtitle={`Overview for ${currentYear}`}
      actions={
        <button className="btn btn--primary" onClick={() => navigate("/invoices/new")}>
          <IconPlus /> New invoice
        </button>
      }
    >
      {!hasAnyData && (
        <div className="card mb-16">
          <div className="card__body">
            <Empty
              icon="🚀"
              title="No invoices yet"
              hint="Import your historical Fakturoid PDFs to see years of reporting immediately, or write your first invoice."
              action={
                <div className="btn-row" style={{ justifyContent: "center" }}>
                  <Link className="btn btn--primary" to="/import">Import PDFs</Link>
                  <Link className="btn" to="/invoices/new">New invoice</Link>
                </div>
              }
            />
          </div>
        </div>
      )}

      <div className="grid grid--stats mb-16">
        <Stat
          label={`Revenue ${currentYear}`}
          value={formatMoney(stats.revenue_czk, "CZK", 0)}
          foot={<>
            <Delta pct={stats.revenue_change_pct} />
            <span className="muted">vs {formatMoney(stats.previous_revenue_czk, "CZK", 0)} in {currentYear - 1}</span>
          </>}
        />
        <Stat
          label="Invoices issued"
          value={stats.invoice_count}
          foot={<span className="muted">
            {stats.client_count} client{stats.client_count === 1 ? "" : "s"} · avg {formatMoney(stats.average_invoice_czk, "CZK", 0)}
          </span>}
        />
        <Stat
          label="Outstanding"
          value={formatMoney(stats.outstanding_czk, "CZK", 0)}
          foot={<span className="muted">
            {stats.average_days_to_payment !== null
              ? `Paid in ${stats.average_days_to_payment} days on average`
              : "Nothing settled yet"}
          </span>}
        />
        <Stat
          label="Overdue"
          value={formatMoney(stats.overdue_czk, "CZK", 0)}
          foot={stats.overdue_count > 0
            ? <Link to="/invoices?status=overdue" className="text-bad" style={{ fontWeight: 600 }}>
                {stats.overdue_count} invoice{stats.overdue_count === 1 ? "" : "s"} past due →
              </Link>
            : <span className="muted">Nothing past due</span>}
        />
      </div>

      {hasAnyData && (
        <div className="grid grid--insights mb-16">
          <div className="card">
            <div className="card__head">
              <h3>Insights</h3>
              <span className="muted" style={{ fontSize: 12.5 }}>worked out from your invoices</span>
            </div>
            {insights.loading ? <Loading /> : insights.error ? (
              <div className="card__body"><ErrorBox message={insights.error} /></div>
            ) : <Insights cards={insights.data!.cards} onOpen={(link) => navigate(link)} />}
          </div>
          {insights.data?.vat_threshold && <VatThresholdCard data={insights.data.vat_threshold} />}
        </div>
      )}

      <div className="card mb-16">
        <div className="card__head">
          <h3>Revenue by month</h3>
          <span className="muted" style={{ fontSize: 12.5 }}>CZK, net of cancelled invoices</span>
        </div>
        {chartHasValues ? (
          <>
            <Legend items={[
              { label: String(currentYear - 1), color: palette.series[1] },
              { label: String(currentYear), color: palette.series[0] },
            ]} />
            <div className="chart-wrap" style={{ padding: "0 10px 10px" }}>
              <ResponsiveContainer>
                <BarChart data={chartData} margin={{ top: 4, right: 8, left: 4, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke={palette.grid} vertical={false} />
                  <XAxis dataKey="month" {...axisProps(palette.text3)} />
                  <YAxis {...axisProps(palette.text3)} tickFormatter={moneyAxisTick} width={58} />
                  <Tooltip
                    content={<VizTooltip />}
                    cursor={{ fill: palette.grid, opacity: 0.45 }}
                  />
                  <Bar dataKey="previous" name={String(currentYear - 1)} fill={palette.series[1]}
                       radius={[4, 4, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="current" name={String(currentYear)} fill={palette.series[0]}
                       radius={[4, 4, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        ) : (
          <div className="card__body"><Empty icon="📊" title="No revenue recorded for these years yet" /></div>
        )}
      </div>

      <div className="grid grid--2">
        <div className="card">
          <div className="card__head">
            <h3>Recent invoices</h3>
            <Link to="/invoices" className="btn btn--sm btn--ghost">View all</Link>
          </div>
          <div className="card__body card__body--flush">
            {recent.loading ? <Loading /> : (recent.data?.length ? (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Number</th><th>Client</th><th>Issued</th>
                      <th className="right">Total</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.data.map((row) => (
                      <tr key={row.id} className="clickable" onClick={() => navigate(`/invoices/${row.id}`)}>
                        <td className="mono nowrap">{row.number}</td>
                        <td>{row.client_name}</td>
                        <td className="nowrap muted">{formatDate(row.issue_date)}</td>
                        <td className="right num nowrap">{formatMoney(row.total, row.currency, 0)}</td>
                        <td><StatusBadge status={statusOf(row)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty title="No invoices yet" />)}
          </div>
        </div>

        <div className="card">
          <div className="card__head">
            <h3>Top clients {currentYear}</h3>
            <Link to="/reports" className="btn btn--sm btn--ghost">Reports</Link>
          </div>
          <div className="card__body">
            {clients.loading ? <Loading /> : (clients.data?.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {clients.data.map((row, index) => (
                  <div key={row.client_name}>
                    <div className="flex justify-between gap-8" style={{ marginBottom: 5 }}>
                      <span style={{ fontWeight: 600 }}>{row.client_name}</span>
                      <span className="num nowrap">{formatMoney(row.revenue_czk, "CZK", 0)}</span>
                    </div>
                    <div className="progress">
                      <div className="progress__bar"
                        style={{ width: `${Math.max(row.share_pct, 1.5)}%`, background: palette.series[index % 8] }} />
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {row.share_pct}% · {row.invoice_count} invoice{row.invoice_count === 1 ? "" : "s"}
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty title="No client revenue yet" />)}
          </div>
        </div>
      </div>
    </Page>
  );
}
