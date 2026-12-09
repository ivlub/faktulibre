import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Page } from "../App";
import { IconBack, IconPlus, IconTrash } from "../components/Icons";
import { ErrorBox, Field, Loading, useAsync, useToast } from "../components/ui";
import { api, BankAccount, Contact, Invoice, Profile } from "../lib/api";
import {
  CURRENCIES, EU_COUNTRIES, addDays, formatMoney, today, toNumber,
} from "../lib/format";

interface Row { name: string; quantity: string; unit: string; unit_price: string; vat_rate: string }

const emptyRow = (unit: string): Row =>
  ({ name: "", quantity: "1", unit, unit_price: "", vat_rate: "21" });

export default function InvoiceEditor() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const settings = useAsync(
    () => api.get<{ profile: Profile; bank_accounts: BankAccount[] }>("/api/settings"), []);
  const contacts = useAsync(() => api.get<Contact[]>("/api/contacts"), []);
  const existing = useAsync(
    () => (isEdit ? api.get<Invoice>(`/api/invoices/${id}`) : Promise.resolve(null)), [id]);

  const [form, setForm] = useState({
    number: "", variable_symbol: "", order_number: "", contact_id: "",
    issue_date: today(), due_date: "", currency: "CZK", language: "cs",
    bank_account_id: "", payment_method: "bank", reverse_charge: false, show_czk_total: true,
    status: "issued", note: "", exchange_rate: "",
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialised, setInitialised] = useState(false);

  const profile = settings.data?.profile;
  const accounts = settings.data?.bank_accounts || [];
  const isVatPayer = profile?.vat_mode === "payer";

  /* ---- seed the form once everything has loaded ---- */
  useEffect(() => {
    if (initialised || !profile) return;

    if (isEdit) {
      if (!existing.data) return;
      const invoice = existing.data;
      setForm({
        number: invoice.number, variable_symbol: invoice.variable_symbol,
        order_number: invoice.order_number, contact_id: String(invoice.contact_id ?? ""),
        issue_date: invoice.issue_date, due_date: invoice.due_date,
        currency: invoice.currency, language: invoice.language,
        bank_account_id: String(invoice.bank_account_id ?? ""),
        payment_method: invoice.payment_method, reverse_charge: invoice.reverse_charge,
        show_czk_total: invoice.show_czk_total ?? true,
        status: invoice.status, note: invoice.note, exchange_rate: invoice.exchange_rate,
      });
      setRows(invoice.items.map((item) => ({
        name: item.name, quantity: String(toNumber(item.quantity)), unit: item.unit,
        unit_price: String(toNumber(item.unit_price)), vat_rate: String(toNumber(item.vat_rate)),
      })));
      setInitialised(true);
      return;
    }

    api.get<{ number: string; variable_symbol: string }>(`/api/invoices/next-number?issue_date=${today()}`)
      .then((next) => {
        setForm((current) => ({
          ...current,
          number: next.number,
          variable_symbol: next.variable_symbol,
          currency: profile.default_currency,
          language: profile.default_language,
          due_date: addDays(today(), profile.default_due_days),
        }));
        setRows([emptyRow(profile.default_unit)]);
        setInitialised(true);
      })
      .catch((err) => setError(err.message));
  }, [profile, existing.data, isEdit, initialised]);

  const selectedContact = useMemo(
    () => contacts.data?.find((c) => String(c.id) === form.contact_id) || null,
    [contacts.data, form.contact_id]);

  const canReverseCharge = useMemo(() => {
    const country = (selectedContact?.country_code || "").toUpperCase();
    return Boolean(country) && country !== "CZ" && EU_COUNTRIES.has(country);
  }, [selectedContact]);

  /* Reverse charge is only meaningful for EU B2B outside Czechia. */
  useEffect(() => {
    if (!canReverseCharge && form.reverse_charge) {
      setForm((current) => ({ ...current, reverse_charge: false }));
    }
  }, [canReverseCharge, form.reverse_charge]);

  const onPickContact = (contactId: string) => {
    const contact = contacts.data?.find((c) => String(c.id) === contactId);
    setForm((current) => ({
      ...current,
      contact_id: contactId,
      currency: contact?.default_currency || current.currency,
      language: contact?.default_language || current.language,
      due_date: contact?.default_due_days
        ? addDays(current.issue_date, contact.default_due_days)
        : current.due_date,
    }));
    if (contact?.default_item_name && rows.length === 1 && !rows[0].name) {
      setRows([{
        ...rows[0],
        name: contact.default_item_name,
        unit_price: contact.default_unit_price ? String(toNumber(contact.default_unit_price)) : "",
      }]);
    }
  };

  const onIssueDateChange = (value: string) => {
    const dueDays = selectedContact?.default_due_days ?? profile?.default_due_days ?? 14;
    setForm((current) => ({ ...current, issue_date: value, due_date: addDays(value, dueDays) }));
  };

  const setRow = (index: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const totals = useMemo(() => {
    let net = 0, vat = 0;
    for (const row of rows) {
      const line = toNumber(row.quantity) * toNumber(row.unit_price);
      net += line;
      if (isVatPayer && !form.reverse_charge) vat += line * toNumber(row.vat_rate) / 100;
    }
    return { net, vat, gross: net + vat };
  }, [rows, isVatPayer, form.reverse_charge]);

  const save = async () => {
    setError(null);
    if (!form.contact_id) { setError("Pick a client first."); return; }
    const usable = rows.filter((row) => row.name.trim() !== "");
    if (!usable.length) { setError("Add at least one line item with a description."); return; }

    setSaving(true);
    try {
      const body = {
        ...form,
        contact_id: Number(form.contact_id),
        bank_account_id: form.bank_account_id ? Number(form.bank_account_id) : null,
        exchange_rate: form.exchange_rate ? form.exchange_rate : null,
        items: usable.map((row) => ({
          name: row.name,
          quantity: row.quantity || "0",
          unit: row.unit,
          unit_price: row.unit_price || "0",
          vat_rate: isVatPayer ? row.vat_rate || "0" : "0",
        })),
      };
      const saved = isEdit
        ? await api.put<Invoice>(`/api/invoices/${id}`, body)
        : await api.post<Invoice>("/api/invoices", body);
      toast(`Invoice ${saved.number} saved.`, "good");
      navigate(`/invoices/${saved.id}`);
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  if (settings.loading || contacts.loading || (isEdit && existing.loading) || !initialised) {
    return <Page title={isEdit ? "Edit invoice" : "New invoice"}><Loading /></Page>;
  }

  const foreign = form.currency !== "CZK";

  return (
    <Page
      title={isEdit ? `Edit ${form.number}` : "New invoice"}
      subtitle={selectedContact?.name || "Pick a client to begin"}
      actions={
        <div className="btn-row">
          <button className="btn" onClick={() => navigate(-1)}><IconBack /> Cancel</button>
          <button className="btn btn--primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save invoice"}
          </button>
        </div>
      }
      narrow
    >
      {error && <ErrorBox message={error} />}

      <div className="card mb-16">
        <div className="card__head"><h3>Client & dates</h3></div>
        <div className="card__body">
          <div className="form-grid">
            <Field label="Client" className="span-2">
              <select className="select" value={form.contact_id}
                      onChange={(e) => onPickContact(e.target.value)}>
                <option value="">— Select a client —</option>
                {contacts.data?.filter((c) => !c.archived).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{c.country_code && c.country_code !== "CZ" ? ` (${c.country_code})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Invoice number">
              <input className="input mono" value={form.number}
                     onChange={(e) => setForm({ ...form, number: e.target.value })} />
            </Field>
            <Field label="Reference (VS)">
              <input className="input mono" value={form.variable_symbol}
                     onChange={(e) => setForm({ ...form, variable_symbol: e.target.value })} />
            </Field>
            <Field label="Issue date">
              <input className="input" type="date" value={form.issue_date}
                     onChange={(e) => onIssueDateChange(e.target.value)} />
            </Field>
            <Field label="Due date">
              <input className="input" type="date" value={form.due_date}
                     onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
            </Field>
            <Field label="Order number">
              <input className="input" value={form.order_number}
                     onChange={(e) => setForm({ ...form, order_number: e.target.value })} />
            </Field>
            <Field label="Status">
              <select className="select" value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="issued">Issued</option>
                <option value="paid">Paid</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </Field>
          </div>
        </div>
      </div>

      <div className="card mb-16">
        <div className="card__head"><h3>Currency, language & payment</h3></div>
        <div className="card__body">
          <div className="form-grid">
            <Field label="Currency">
              <select className="select" value={form.currency}
                      onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Invoice language">
              <select className="select" value={form.language}
                      onChange={(e) => setForm({ ...form, language: e.target.value })}>
                <option value="cs">Čeština</option>
                <option value="en">English</option>
                <option value="sk">Slovenčina</option>
                <option value="de">Deutsch</option>
              </select>
            </Field>
            <Field label="Bank account"
                   hint={accounts.length ? undefined : "Add one in Settings"}>
              <select className="select" value={form.bank_account_id}
                      onChange={(e) => setForm({ ...form, bank_account_id: e.target.value })}>
                <option value="">Auto (match currency)</option>
                {accounts.filter((a) => !a.archived).map((a) => (
                  <option key={a.id} value={a.id}>{a.label || a.iban} · {a.currency}</option>
                ))}
              </select>
            </Field>
            <Field label="Payment method">
              <select className="select" value={form.payment_method}
                      onChange={(e) => setForm({ ...form, payment_method: e.target.value })}>
                <option value="bank">Bank transfer</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </select>
            </Field>
            {foreign && (
              <Field label="Exchange rate to CZK"
                     hint="Leave blank to use the ČNB rate for the issue date">
                <input className="input num" value={form.exchange_rate} placeholder="auto"
                       onChange={(e) => setForm({ ...form, exchange_rate: e.target.value })} />
              </Field>
            )}
          </div>

          {foreign && (
            <label className="checkbox mt-16">
              <input type="checkbox" checked={form.show_czk_total}
                     onChange={(e) => setForm({ ...form, show_czk_total: e.target.checked })} />
              <span>
                <b>Show CZK equivalent</b> on the invoice
                <span className="muted"> (the ČNB-rate total line under the amount due)</span>
              </span>
            </label>
          )}
          {canReverseCharge && (
            <label className="checkbox mt-16">
              <input type="checkbox" checked={form.reverse_charge}
                     onChange={(e) => setForm({ ...form, reverse_charge: e.target.checked })} />
              <span>
                <b>Reverse charge</b> — VAT accounted for by the recipient
                <span className="muted"> (EU B2B, Art. 196)</span>
              </span>
            </label>
          )}
          {!canReverseCharge && selectedContact && (
            <div className="field__hint mt-16">
              Reverse charge applies to EU business clients outside Czechia.
              This client is in {selectedContact.country_code || "—"}.
            </div>
          )}
        </div>
      </div>

      <div className="card mb-16">
        <div className="card__head">
          <h3>Line items</h3>
          <button className="btn btn--sm" onClick={() => setRows([...rows, emptyRow(profile!.default_unit)])}>
            <IconPlus /> Add line
          </button>
        </div>
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th style={{ minWidth: 220 }}>Description</th>
                  <th style={{ width: 90 }} className="right">Qty</th>
                  <th style={{ width: 80 }}>Unit</th>
                  <th style={{ width: 130 }} className="right">Unit price</th>
                  {isVatPayer && <th style={{ width: 80 }} className="right">VAT %</th>}
                  <th style={{ width: 130 }} className="right">Line total</th>
                  <th style={{ width: 44 }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    <td>
                      <input className="input" value={row.name} placeholder="What are you billing for?"
                             onChange={(e) => setRow(index, { name: e.target.value })} />
                    </td>
                    <td>
                      <input className="input num right" value={row.quantity} inputMode="decimal"
                             onChange={(e) => setRow(index, { quantity: e.target.value })} />
                    </td>
                    <td>
                      <input className="input" value={row.unit}
                             onChange={(e) => setRow(index, { unit: e.target.value })} />
                    </td>
                    <td>
                      <input className="input num right" value={row.unit_price} inputMode="decimal"
                             onChange={(e) => setRow(index, { unit_price: e.target.value })} />
                    </td>
                    {isVatPayer && (
                      <td>
                        <input className="input num right" value={row.vat_rate} inputMode="decimal"
                               disabled={form.reverse_charge}
                               onChange={(e) => setRow(index, { vat_rate: e.target.value })} />
                      </td>
                    )}
                    <td className="right num nowrap" style={{ fontWeight: 600 }}>
                      {formatMoney(toNumber(row.quantity) * toNumber(row.unit_price), form.currency)}
                    </td>
                    <td>
                      <button className="btn btn--ghost btn--icon" title="Remove line"
                              disabled={rows.length === 1}
                              onClick={() => setRows(rows.filter((_, i) => i !== index))}>
                        <IconTrash />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", padding: "16px 18px",
                        display: "flex", justifyContent: "flex-end" }}>
            <div style={{ minWidth: 280 }}>
              {isVatPayer && !form.reverse_charge && (
                <>
                  <div className="kv"><span className="kv__k">Subtotal</span>
                    <span className="kv__v num">{formatMoney(totals.net, form.currency)}</span></div>
                  <div className="kv"><span className="kv__k">VAT</span>
                    <span className="kv__v num">{formatMoney(totals.vat, form.currency)}</span></div>
                </>
              )}
              <div className="kv" style={{ fontSize: 17, paddingTop: 10 }}>
                <span className="kv__k" style={{ fontWeight: 600, color: "var(--text)" }}>Total</span>
                <span className="kv__v num" style={{ fontWeight: 700 }}>
                  {formatMoney(totals.gross, form.currency)}
                </span>
              </div>
              {form.reverse_charge && (
                <div className="field__hint" style={{ textAlign: "right" }}>
                  VAT reverse-charged to the recipient
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card__head"><h3>Note</h3></div>
        <div className="card__body">
          <textarea className="textarea" value={form.note} placeholder="Shown on the invoice under the payment details"
                    onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </div>
      </div>
    </Page>
  );
}
