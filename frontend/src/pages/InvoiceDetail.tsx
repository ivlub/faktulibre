import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Page } from "../App";
import {
  IconBack, IconCheck, IconCopy, IconDownload, IconEdit, IconTrash, IconWarn,
} from "../components/Icons";
import {
  Confirm, ErrorBox, Loading, StatusBadge, useAsync, useToast,
} from "../components/ui";
import { api, Invoice, download } from "../lib/api";
import { COUNTRY_NAME, formatDate, formatMoney, statusOf, toNumber } from "../lib/format";

export default function InvoiceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data, error, loading, reload } = useAsync(
    () => api.get<Invoice>(`/api/invoices/${id}`), [id]);

  if (loading) return <Page title="Invoice"><Loading /></Page>;
  if (error) return <Page title="Invoice"><ErrorBox message={error} /></Page>;
  const invoice = data!;

  const setStatus = async (status: string) => {
    await api.post(`/api/invoices/${id}/status`, { status });
    toast(status === "paid" ? "Marked as paid." : `Status set to ${status}.`, "good");
    reload();
  };

  const duplicate = async () => {
    const created = await api.post<{ id: number; number: string }>(`/api/invoices/${id}/duplicate`);
    toast(`Created ${created.number} as a draft.`, "good");
    navigate(`/invoices/${created.id}/edit`);
  };

  const remove = async () => {
    await api.del(`/api/invoices/${id}`);
    toast(`Invoice ${invoice.number} deleted.`);
    navigate("/invoices");
  };

  const warnings = (invoice.import_warnings || "").split("\n").filter(Boolean);

  return (
    <Page
      title={invoice.number}
      subtitle={`${invoice.client_name} · issued ${formatDate(invoice.issue_date)}`}
      actions={
        <div className="btn-row">
          <button className="btn btn--ghost btn--icon" onClick={() => navigate("/invoices")} title="Back">
            <IconBack />
          </button>
          {invoice.status !== "paid" && invoice.status !== "cancelled" && (
            <button className="btn" onClick={() => setStatus("paid")}><IconCheck /> Mark paid</button>
          )}
          <button className="btn" onClick={duplicate}><IconCopy /> Duplicate</button>
          <button className="btn" onClick={() => navigate(`/invoices/${id}/edit`)}><IconEdit /> Edit</button>
          <button className="btn btn--primary"
                  onClick={() => download(`/api/invoices/${id}/pdf?download=true`)}>
            <IconDownload /> PDF
          </button>
        </div>
      }
    >
      {warnings.length > 0 && (
        <div className="alert alert--warn">
          <IconWarn />
          <div>
            <b>Imported with warnings</b>
            <ul style={{ margin: "5px 0 0", paddingLeft: 18 }}>
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
            {invoice.import_filename && (
              <div className="muted" style={{ marginTop: 5, fontSize: 12 }}>
                Source: {invoice.import_filename}
                {invoice.import_confidence !== null &&
                  ` · confidence ${Math.round(invoice.import_confidence * 100)}%`}
              </div>
            )}
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "start" }}
           className="detail-grid">
        <div className="card">
          <div className="card__head">
            <h3>Document preview</h3>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {invoice.language.toUpperCase()} · {invoice.currency}
            </span>
            <a className="btn btn--sm" href={`/api/invoices/${id}/pdf`}
               target="_blank" rel="noreferrer">Open in new tab</a>
          </div>
          <div className="card__body card__body--flush">
            <iframe
              title="Invoice PDF"
              src={`/api/invoices/${id}/pdf#toolbar=0&navpanes=0`}
              style={{ width: "100%", height: 780, border: 0, borderRadius: "0 0 12px 12px",
                       background: "var(--surface-sunk)" }}
            />
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card">
            <div className="card__head"><h3>Summary</h3></div>
            <div className="card__body">
              <div className="kv">
                <span className="kv__k">Status</span>
                <span className="kv__v"><StatusBadge status={statusOf(invoice)} /></span>
              </div>
              <div className="kv"><span className="kv__k">Total</span>
                <span className="kv__v num">{formatMoney(invoice.total, invoice.currency)}</span></div>
              {invoice.currency !== "CZK" && (
                <>
                  <div className="kv"><span className="kv__k">In CZK</span>
                    <span className="kv__v num">{formatMoney(invoice.total_czk, "CZK")}</span></div>
                  <div className="kv"><span className="kv__k">Rate used</span>
                    <span className="kv__v num">{toNumber(invoice.exchange_rate).toFixed(3)}</span></div>
                </>
              )}
              <div className="kv"><span className="kv__k">Issued</span>
                <span className="kv__v">{formatDate(invoice.issue_date)}</span></div>
              <div className="kv"><span className="kv__k">Due</span>
                <span className="kv__v">{formatDate(invoice.due_date)}</span></div>
              {invoice.paid_on && (
                <div className="kv"><span className="kv__k">Paid on</span>
                  <span className="kv__v text-good">{formatDate(invoice.paid_on)}</span></div>
              )}
              <div className="kv"><span className="kv__k">Reference</span>
                <span className="kv__v mono">{invoice.variable_symbol || "—"}</span></div>
              {invoice.reverse_charge && (
                <div className="kv"><span className="kv__k">VAT</span>
                  <span className="kv__v">Reverse charge</span></div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card__head"><h3>Client</h3></div>
            <div className="card__body">
              <div style={{ fontWeight: 650, marginBottom: 4 }}>
                {invoice.contact_id
                  ? <Link to={`/contacts?open=${invoice.contact_id}`} style={{ color: "var(--accent-text)" }}>
                      {invoice.client_name}
                    </Link>
                  : invoice.client_name}
              </div>
              <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
                {invoice.client_street && <>{invoice.client_street}<br /></>}
                {invoice.client_zip} {invoice.client_city}<br />
                {COUNTRY_NAME[invoice.client_country_code] || invoice.client_country_code}
              </div>
              {(invoice.client_ico || invoice.client_vat_id) && (
                <div style={{ marginTop: 10, fontSize: 13 }}>
                  {invoice.client_ico && <div><span className="muted">Reg. no. </span>{invoice.client_ico}</div>}
                  {(invoice.client_vat_id || invoice.client_dic) &&
                    <div><span className="muted">VAT no. </span>{invoice.client_vat_id || invoice.client_dic}</div>}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card__head"><h3>Line items</h3></div>
            <div className="card__body">
              {invoice.items.map((item, index) => (
                <div key={index} className="kv" style={{ alignItems: "flex-start" }}>
                  <span className="kv__k" style={{ flex: 1, color: "var(--text-2)" }}>
                    {item.name}
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {toNumber(item.quantity)} {item.unit} × {formatMoney(item.unit_price, invoice.currency)}
                    </div>
                  </span>
                  <span className="kv__v num nowrap">{formatMoney(item.total, invoice.currency)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="btn-row">
            {invoice.status !== "cancelled" && (
              <button className="btn btn--sm" onClick={() => setStatus("cancelled")}>Cancel invoice</button>
            )}
            {invoice.status === "paid" && (
              <button className="btn btn--sm" onClick={() => setStatus("issued")}>Mark unpaid</button>
            )}
            <button className="btn btn--sm btn--danger" onClick={() => setConfirmDelete(true)}>
              <IconTrash /> Delete
            </button>
          </div>
        </div>
      </div>

      {confirmDelete && (
        <Confirm
          title={`Delete invoice ${invoice.number}?`}
          message="This permanently removes the invoice and its line items. Exported PDFs and backups are unaffected."
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </Page>
  );
}
