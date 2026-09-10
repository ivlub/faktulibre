import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Page } from "../App";
import { IconDownload, IconPlus, IconSearch } from "../components/Icons";
import { Empty, ErrorBox, Field, Loading, StatusBadge, useAsync } from "../components/ui";
import { api, InvoiceListRow, download } from "../lib/api";
import { CURRENCIES, formatDate, formatMoney, statusOf, toNumber } from "../lib/format";

export default function Invoices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const year = params.get("year") || "";
  const status = params.get("status") || "all";
  const currency = params.get("currency") || "";
  const [search, setSearch] = useState(params.get("q") || "");

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const years = useAsync(() => api.get<number[]>("/api/invoices/years"), []);

  const query = useMemo(() => {
    const parts = new URLSearchParams();
    if (year) parts.set("year", year);
    if (status && status !== "all") parts.set("status", status);
    if (currency) parts.set("currency", currency);
    if (params.get("q")) parts.set("q", params.get("q")!);
    if (params.get("contact_id")) parts.set("contact_id", params.get("contact_id")!);
    return parts.toString();
  }, [year, status, currency, params]);

  const invoices = useAsync(
    () => api.get<InvoiceListRow[]>(`/api/invoices?${query}`), [query]);

  const totals = useMemo(() => {
    const rows = invoices.data || [];
    return {
      count: rows.length,
      czk: rows.reduce((sum, row) => sum + toNumber(row.total_czk), 0),
    };
  }, [invoices.data]);

  const exportQuery = year ? `?year=${year}` : "";

  return (
    <Page
      title="Invoices"
      subtitle={`${totals.count} invoice${totals.count === 1 ? "" : "s"} · ${formatMoney(totals.czk, "CZK", 0)} total`}
      actions={
        <div className="btn-row">
          <button className="btn" onClick={() => download(`/api/exports/invoices.xlsx${exportQuery}`)}>
            <IconDownload /> Excel
          </button>
          <button className="btn btn--primary" onClick={() => navigate("/invoices/new")}>
            <IconPlus /> New invoice
          </button>
        </div>
      }
    >
      <div className="filters">
        <Field label="Search" className="field--grow">
          <form onSubmit={(e) => { e.preventDefault(); setParam("q", search); }}
                style={{ position: "relative" }}>
            <IconSearch className="muted" style={{ position: "absolute", left: 10, top: 9 }} />
            <input className="input" style={{ paddingLeft: 34 }} value={search}
              placeholder="Number, client, reference, note…"
              onChange={(e) => setSearch(e.target.value)}
              onBlur={() => setParam("q", search)} />
          </form>
        </Field>
        <Field label="Year">
          <select className="select" value={year} onChange={(e) => setParam("year", e.target.value)}>
            <option value="">All years</option>
            {years.data?.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select className="select" value={status} onChange={(e) => setParam("status", e.target.value)}>
            <option value="all">All</option>
            <option value="issued">Issued</option>
            <option value="paid">Paid</option>
            <option value="overdue">Overdue</option>
            <option value="draft">Draft</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </Field>
        <Field label="Currency">
          <select className="select" value={currency} onChange={(e) => setParam("currency", e.target.value)}>
            <option value="">All</option>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>

      <div className="card">
        <div className="card__body card__body--flush">
          {invoices.error && <div style={{ padding: 18 }}><ErrorBox message={invoices.error} /></div>}
          {invoices.loading ? <Loading /> : (invoices.data?.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Client</th>
                    <th>Issued</th>
                    <th>Due</th>
                    <th className="right">Total</th>
                    <th className="right">CZK</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.data.map((row) => (
                    <tr key={row.id} className="clickable" onClick={() => navigate(`/invoices/${row.id}`)}>
                      <td className="mono nowrap">
                        {row.number}
                        {row.source === "imported" && (
                          <span className="badge badge--neutral" style={{ marginLeft: 6, fontSize: 10 }}>
                            imported
                          </span>
                        )}
                      </td>
                      <td>
                        {row.client_name}
                        {row.reverse_charge && (
                          <span className="badge badge--neutral" style={{ marginLeft: 6, fontSize: 10 }}>RC</span>
                        )}
                      </td>
                      <td className="nowrap muted">{formatDate(row.issue_date)}</td>
                      <td className="nowrap muted">{formatDate(row.due_date)}</td>
                      <td className="right num nowrap">{formatMoney(row.total, row.currency, 0)}</td>
                      <td className="right num nowrap muted">
                        {row.currency === "CZK" ? "—" : formatMoney(row.total_czk, "CZK", 0)}
                      </td>
                      <td><StatusBadge status={statusOf(row)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              icon="🧾"
              title="No invoices match these filters"
              hint="Try clearing the filters, or create a new invoice."
            />
          ))}
        </div>
      </div>
    </Page>
  );
}
