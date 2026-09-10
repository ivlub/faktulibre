import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Page } from "../App";
import { IconEdit, IconPlus, IconSearch, IconTrash } from "../components/Icons";
import {
  Confirm, Empty, ErrorBox, Field, Loading, Modal, useAsync, useToast,
} from "../components/ui";
import { api, Contact } from "../lib/api";
import { COUNTRY_NAME, CURRENCIES, EU_COUNTRIES, formatMoney } from "../lib/format";

const blank: Partial<Contact> = {
  name: "", street: "", street2: "", city: "", zip: "", country_code: "CZ",
  ico: "", dic: "", vat_id: "", email: "", phone: "", web: "", note: "",
  default_currency: "", default_due_days: null, default_language: "",
  default_item_name: "", default_unit_price: null,
};

export default function Contacts() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Partial<Contact> | null>(null);
  const [deleting, setDeleting] = useState<Contact | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { data, error, loading, reload } = useAsync(
    () => api.get<Contact[]>(`/api/contacts${search ? `?q=${encodeURIComponent(search)}` : ""}`), [search]);

  // Deep link from an invoice: /contacts?open=12
  useEffect(() => {
    const open = params.get("open");
    if (open && data) {
      const match = data.find((c) => String(c.id) === open);
      if (match) {
        setEditing(match);
        const next = new URLSearchParams(params);
        next.delete("open");
        setParams(next, { replace: true });
      }
    }
  }, [params, data]);

  const save = async () => {
    if (!editing?.name?.trim()) { setFormError("A client name is required."); return; }
    setFormError(null);
    try {
      if (editing.id) await api.put(`/api/contacts/${editing.id}`, editing);
      else await api.post("/api/contacts", editing);
      toast(`Saved ${editing.name}.`, "good");
      setEditing(null);
      reload();
    } catch (err: any) {
      setFormError(err.message || String(err));
    }
  };

  const remove = async () => {
    if (!deleting) return;
    const result = await api.del<{ archived: boolean; message?: string }>(`/api/contacts/${deleting.id}`);
    toast(result.message || `Deleted ${deleting.name}.`, result.archived ? "info" : "good");
    reload();
  };

  const lookupAres = async () => {
    if (!editing?.ico) return;
    setLookupBusy(true);
    setFormError(null);
    try {
      const found = await api.get<Partial<Contact>>(`/api/contacts/lookup/ares/${editing.ico}`);
      setEditing((current) => ({ ...current, ...found }));
      toast(`Loaded ${found.name} from ARES.`, "good");
    } catch (err: any) {
      setFormError(err.message || String(err));
    } finally {
      setLookupBusy(false);
    }
  };

  const set = (patch: Partial<Contact>) => setEditing((current) => ({ ...current, ...patch }));

  return (
    <Page
      title="Contacts"
      subtitle={`${data?.length ?? 0} client${data?.length === 1 ? "" : "s"}`}
      actions={
        <button className="btn btn--primary" onClick={() => { setEditing({ ...blank }); setFormError(null); }}>
          <IconPlus /> New contact
        </button>
      }
    >
      <div className="filters">
        <Field label="Search" className="field--grow">
          <div style={{ position: "relative" }}>
            <IconSearch className="muted" style={{ position: "absolute", left: 10, top: 9 }} />
            <input className="input" style={{ paddingLeft: 34 }} value={search}
                   placeholder="Name, reg. no., city, email…"
                   onChange={(e) => setSearch(e.target.value)} />
          </div>
        </Field>
      </div>

      <div className="card">
        <div className="card__body card__body--flush">
          {error && <div style={{ padding: 18 }}><ErrorBox message={error} /></div>}
          {loading ? <Loading /> : (data?.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Name</th><th>Country</th><th>Reg. no.</th><th>VAT no.</th>
                    <th className="right">Invoices</th><th className="right">Revenue</th><th style={{ width: 90 }} />
                  </tr>
                </thead>
                <tbody>
                  {data.map((contact) => (
                    <tr key={contact.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{contact.name}</div>
                        {contact.city && <div className="muted" style={{ fontSize: 12 }}>{contact.city}</div>}
                      </td>
                      <td className="nowrap">
                        {COUNTRY_NAME[contact.country_code] || contact.country_code || "—"}
                        {EU_COUNTRIES.has(contact.country_code) && contact.country_code !== "CZ" && (
                          <span className="badge badge--neutral" style={{ marginLeft: 6, fontSize: 10 }}>EU</span>
                        )}
                      </td>
                      <td className="mono">{contact.ico || "—"}</td>
                      <td className="mono">{contact.vat_id || contact.dic || "—"}</td>
                      <td className="right num">
                        {contact.invoice_count > 0 ? (
                          <button className="btn btn--sm btn--ghost"
                                  onClick={() => navigate(`/invoices?contact_id=${contact.id}`)}>
                            {contact.invoice_count}
                          </button>
                        ) : "0"}
                      </td>
                      <td className="right num nowrap">{formatMoney(contact.revenue_czk, "CZK", 0)}</td>
                      <td>
                        <div className="btn-row" style={{ flexWrap: "nowrap" }}>
                          <button className="btn btn--ghost btn--icon" title="Edit"
                                  onClick={() => { setEditing(contact); setFormError(null); }}>
                            <IconEdit />
                          </button>
                          <button className="btn btn--ghost btn--icon" title="Delete"
                                  onClick={() => setDeleting(contact)}>
                            <IconTrash />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon="👥" title="No contacts yet"
                   hint="Add one by hand, or import your Fakturoid PDFs — clients are created automatically." />
          ))}
        </div>
      </div>

      {editing && (
        <Modal
          title={editing.id ? `Edit ${editing.name}` : "New contact"}
          onClose={() => setEditing(null)}
          wide
          footer={<>
            <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn btn--primary" onClick={save}>Save contact</button>
          </>}
        >
          {formError && <ErrorBox message={formError} />}
          <div className="form-grid form-grid--2">
            <Field label="Name" className="span-2">
              <input className="input" value={editing.name || ""} autoFocus
                     onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Reg. no. (IČO)" hint="Czech companies can be filled from ARES">
              <div className="flex gap-8">
                <input className="input mono" value={editing.ico || ""}
                       onChange={(e) => set({ ico: e.target.value })} />
                <button className="btn" onClick={lookupAres} disabled={!editing.ico || lookupBusy}>
                  {lookupBusy ? "…" : "ARES"}
                </button>
              </div>
            </Field>
            <Field label="VAT no. (DIČ)">
              <input className="input mono" value={editing.vat_id || editing.dic || ""}
                     onChange={(e) => set({ vat_id: e.target.value, dic: e.target.value })} />
            </Field>
            <Field label="Street" className="span-2">
              <input className="input" value={editing.street || ""}
                     onChange={(e) => set({ street: e.target.value })} />
            </Field>
            <Field label="ZIP">
              <input className="input" value={editing.zip || ""}
                     onChange={(e) => set({ zip: e.target.value })} />
            </Field>
            <Field label="City">
              <input className="input" value={editing.city || ""}
                     onChange={(e) => set({ city: e.target.value })} />
            </Field>
            <Field label="Country">
              <select className="select" value={editing.country_code || "CZ"}
                      onChange={(e) => set({ country_code: e.target.value })}>
                {Object.entries(COUNTRY_NAME).map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </Field>
            <Field label="Email">
              <input className="input" type="email" value={editing.email || ""}
                     onChange={(e) => set({ email: e.target.value })} />
            </Field>

            <div className="span-2" style={{ borderTop: "1px solid var(--border)", paddingTop: 14, marginTop: 4 }}>
              <h3 style={{ marginBottom: 10 }}>Invoice defaults</h3>
            </div>
            <Field label="Currency">
              <select className="select" value={editing.default_currency || ""}
                      onChange={(e) => set({ default_currency: e.target.value })}>
                <option value="">Use global default</option>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Language">
              <select className="select" value={editing.default_language || ""}
                      onChange={(e) => set({ default_language: e.target.value })}>
                <option value="">Use global default</option>
                <option value="cs">Čeština</option>
                <option value="en">English</option>
                <option value="sk">Slovenčina</option>
                <option value="de">Deutsch</option>
              </select>
            </Field>
            <Field label="Payment terms (days)">
              <input className="input num" inputMode="numeric" value={editing.default_due_days ?? ""}
                     placeholder="Use global default"
                     onChange={(e) => set({ default_due_days: e.target.value ? Number(e.target.value) : null })} />
            </Field>
            <Field label="Default unit price">
              <input className="input num" inputMode="decimal" value={editing.default_unit_price ?? ""}
                     onChange={(e) => set({ default_unit_price: e.target.value || null })} />
            </Field>
            <Field label="Default line description" className="span-2">
              <input className="input" value={editing.default_item_name || ""}
                     placeholder="e.g. Full Stack Development Services"
                     onChange={(e) => set({ default_item_name: e.target.value })} />
            </Field>
            <Field label="Note" className="span-2">
              <textarea className="textarea" value={editing.note || ""}
                        onChange={(e) => set({ note: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}

      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          message={deleting.invoice_count > 0
            ? `This client has ${deleting.invoice_count} invoice(s), so it will be archived rather than deleted — the history stays intact.`
            : "This contact has no invoices and will be permanently removed."}
          confirmLabel={deleting.invoice_count > 0 ? "Archive" : "Delete"}
          onConfirm={remove}
          onClose={() => setDeleting(null)}
        />
      )}
    </Page>
  );
}
