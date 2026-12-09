import { useEffect, useState } from "react";
import { Page } from "../App";
import { IconDownload, IconPlus, IconTrash } from "../components/Icons";
import {
  Confirm, ErrorBox, Field, Loading, Modal, useAsync, useToast,
} from "../components/ui";
import { api, BankAccount, Profile, download } from "../lib/api";
import { CURRENCIES } from "../lib/format";

const TABS = [
  { key: "company", label: "Company" },
  { key: "banking", label: "Bank accounts" },
  { key: "invoicing", label: "Invoicing defaults" },
  { key: "data", label: "Backup & data" },
];

export default function SettingsPage() {
  const toast = useToast();
  const [tab, setTab] = useState("company");
  const { data, error, loading, reload } = useAsync(
    () => api.get<{ profile: Profile; bank_accounts: BankAccount[] }>("/api/settings"), []);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (data?.profile) setProfile(data.profile); }, [data]);

  if (loading || !profile) return <Page title="Settings"><Loading /></Page>;
  if (error) return <Page title="Settings"><ErrorBox message={error} /></Page>;

  const set = (patch: Partial<Profile>) => setProfile({ ...profile, ...patch });

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/api/settings", profile);
      toast("Settings saved.", "good");
      reload();
    } catch (err: any) {
      toast(err.message || String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page
      title="Settings"
      subtitle="Your details, bank accounts and invoice defaults"
      actions={
        tab !== "data" && tab !== "banking" ? (
          <button className="btn btn--primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        ) : undefined
      }
      narrow
    >
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`tab${tab === t.key ? " active" : ""}`}
                  onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {tab === "company" && (
        <div className="card">
          <div className="card__head"><h3>Issuer details</h3></div>
          <div className="card__body">
            <div className="form-grid form-grid--2">
              <Field label="Name" className="span-2">
                <input className="input" value={profile.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Street" className="span-2">
                <input className="input" value={profile.street} onChange={(e) => set({ street: e.target.value })} />
              </Field>
              <Field label="ZIP">
                <input className="input" value={profile.zip} onChange={(e) => set({ zip: e.target.value })} />
              </Field>
              <Field label="City">
                <input className="input" value={profile.city} onChange={(e) => set({ city: e.target.value })} />
              </Field>
              <Field label="Reg. no. (IČO)">
                <input className="input mono" value={profile.ico} onChange={(e) => set({ ico: e.target.value })} />
              </Field>
              <Field label="VAT no. (DIČ)">
                <input className="input mono" value={profile.dic} onChange={(e) => set({ dic: e.target.value })}
                       disabled={profile.vat_mode === "none"} />
              </Field>
              <Field label="VAT status" className="span-2"
                     hint="Drives what appears on the invoice and whether reverse charge is offered.">
                <select className="select" value={profile.vat_mode}
                        onChange={(e) => set({ vat_mode: e.target.value })}>
                  <option value="none">Not VAT registered (neplátce DPH)</option>
                  <option value="identified">Identified person (identifikovaná osoba)</option>
                  <option value="payer">VAT payer (plátce DPH)</option>
                </select>
              </Field>
              <Field label="Email">
                <input className="input" type="email" value={profile.email}
                       onChange={(e) => set({ email: e.target.value })} />
              </Field>
              <Field label="Phone">
                <input className="input" value={profile.phone} onChange={(e) => set({ phone: e.target.value })} />
              </Field>
              <Field label="Website" className="span-2">
                <input className="input" value={profile.web} onChange={(e) => set({ web: e.target.value })} />
              </Field>
              <Field label="Accent colour" hint="Used on the PDF and in the app">
                <div className="flex gap-8 items-center">
                  <input type="color" value={profile.accent_color}
                         onChange={(e) => set({ accent_color: e.target.value })}
                         style={{ width: 44, height: 36, padding: 2, border: "1px solid var(--border-strong)",
                                  borderRadius: 8, background: "var(--surface)", cursor: "pointer" }} />
                  <input className="input mono" value={profile.accent_color}
                         onChange={(e) => set({ accent_color: e.target.value })} />
                </div>
              </Field>
              <Field label="Logo" hint="PNG, JPG, SVG or WebP, up to 4 MB">
                <LogoUpload profile={profile} onDone={reload} />
              </Field>
              <Field label="Footer note (Czech invoices)" className="span-2">
                <input className="input" value={profile.register_note_cs}
                       onChange={(e) => set({ register_note_cs: e.target.value })} />
              </Field>
              <Field label="Footer note (foreign-language invoices)" className="span-2">
                <input className="input" value={profile.register_note_en}
                       onChange={(e) => set({ register_note_en: e.target.value })} />
              </Field>
            </div>
          </div>
        </div>
      )}

      {tab === "banking" && <Banking accounts={data!.bank_accounts} onChange={reload} />}

      {tab === "invoicing" && (
        <div className="card">
          <div className="card__head"><h3>Defaults for new invoices</h3></div>
          <div className="card__body">
            <div className="form-grid form-grid--2">
              <Field label="Currency">
                <select className="select" value={profile.default_currency}
                        onChange={(e) => set({ default_currency: e.target.value })}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Language">
                <select className="select" value={profile.default_language}
                        onChange={(e) => set({ default_language: e.target.value })}>
                  <option value="cs">Čeština</option>
                  <option value="en">English</option>
                  <option value="sk">Slovenčina</option>
                  <option value="de">Deutsch</option>
                </select>
              </Field>
              <Field label="Payment terms (days)">
                <input className="input num" inputMode="numeric" value={profile.default_due_days}
                       onChange={(e) => set({ default_due_days: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="Default unit">
                <input className="input" value={profile.default_unit}
                       onChange={(e) => set({ default_unit: e.target.value })} />
              </Field>
              <Field label="Invoice number pattern"
                     hint="{YYYY} year · {MM} month · {NN} sequence (zero-padded to the token length)">
                <input className="input mono" value={profile.number_pattern}
                       onChange={(e) => set({ number_pattern: e.target.value })} />
              </Field>
              <Field label="Reference (VS) pattern" hint="Digits only; used as the payment reference">
                <input className="input mono" value={profile.variable_symbol_pattern}
                       onChange={(e) => set({ variable_symbol_pattern: e.target.value })} />
              </Field>
            </div>
            <div className="alert alert--info mt-16">
              The sequence restarts every year. With <b>{profile.number_pattern}</b> the next
              invoice of {new Date().getFullYear()} would be
              {" "}<b>{profile.number_pattern
                    .replace("{YYYY}", String(new Date().getFullYear()))
                    .replace("{YY}", String(new Date().getFullYear()).slice(2))
                    .replace("{MM}", String(new Date().getMonth() + 1).padStart(2, "0"))
                    .replace(/\{(N+)\}/, (_, n) => "1".padStart(n.length, "0"))}</b>.
            </div>
          </div>
        </div>
      )}

      {tab === "data" && <DataTab />}
    </Page>
  );
}

/* ------------------------------------------------------------------ */
function LogoUpload({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await api.upload("/api/settings/logo", form);
      toast("Logo uploaded.", "good");
      onDone();
    } catch (err: any) {
      toast(err.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex gap-8 items-center wrap">
      <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp"
             onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
             disabled={busy} style={{ fontSize: 12.5 }} />
      {profile.logo_filename && (
        <button className="btn btn--sm btn--danger" onClick={async () => {
          await api.del("/api/settings/logo"); toast("Logo removed."); onDone();
        }}>Remove</button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
const blankAccount: Partial<BankAccount> = {
  label: "", currency: "CZK", account_number: "", bank_code: "", sort_code: "", account_holder: "", bank_name: "",
  iban: "", bic: "", is_default: false, sort_order: 0,
};

function Banking({ accounts, onChange }: { accounts: BankAccount[]; onChange: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<BankAccount> | null>(null);
  const [deleting, setDeleting] = useState<BankAccount | null>(null);

  const save = async () => {
    if (!editing) return;
    try {
      if (editing.id) await api.put(`/api/settings/bank-accounts/${editing.id}`, editing);
      else await api.post("/api/settings/bank-accounts", editing);
      toast("Bank account saved.", "good");
      setEditing(null);
      onChange();
    } catch (err: any) {
      toast(err.message || String(err), "error");
    }
  };

  return (
    <>
      <div className="card">
        <div className="card__head">
          <h3>Bank accounts</h3>
          <button className="btn btn--sm btn--primary" onClick={() => setEditing({ ...blankAccount })}>
            <IconPlus /> Add account
          </button>
        </div>
        <div className="card__body card__body--flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Label</th><th>Currency</th><th>Account</th><th>IBAN</th>
                  <th>SWIFT</th><th style={{ width: 90 }} />
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.id}>
                    <td>
                      <b>{account.label || "—"}</b>
                      {account.is_default && (
                        <span className="badge badge--issued" style={{ marginLeft: 6, fontSize: 10 }}>default</span>
                      )}
                    </td>
                    <td>{account.currency}</td>
                    <td className="mono">{account.sort_code ? `${account.sort_code} · ` : ""}{account.account_number || "—"}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{account.iban || "—"}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{account.bic || "—"}</td>
                    <td>
                      <div className="btn-row" style={{ flexWrap: "nowrap" }}>
                        <button className="btn btn--sm btn--ghost" onClick={() => setEditing(account)}>Edit</button>
                        <button className="btn btn--ghost btn--icon" onClick={() => setDeleting(account)}>
                          <IconTrash />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="alert alert--info mt-16">
        A QR payment code is drawn automatically: <b>SPAYD</b> for CZK invoices and the
        European <b>EPC</b> standard for EUR. Both need the IBAN filled in.
      </div>

      {editing && (
        <Modal title={editing.id ? "Edit bank account" : "New bank account"} onClose={() => setEditing(null)}
               footer={<>
                 <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                 <button className="btn btn--primary" onClick={save}>Save</button>
               </>}>
          <div className="form-grid form-grid--2">
            <Field label="Label" className="span-2">
              <input className="input" value={editing.label || ""} autoFocus
                     placeholder="e.g. Komerční banka – CZK"
                     onChange={(e) => setEditing({ ...editing, label: e.target.value })} />
            </Field>
            <Field label="Currency">
              <select className="select" value={editing.currency}
                      onChange={(e) => setEditing({ ...editing, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Bank name">
              <input className="input" value={editing.bank_name || ""}
                     onChange={(e) => setEditing({ ...editing, bank_name: e.target.value })} />
            </Field>
            <Field label="Account number"
                   hint={editing.currency === "GBP" ? "UK format, 8 digits, e.g. 12345678" : "Czech format, e.g. 123456-1234567890/0800"}
                   className={editing.currency === "GBP" ? undefined : "span-2"}>
              <input className="input mono" value={editing.account_number || ""}
                     onChange={(e) => setEditing({ ...editing, account_number: e.target.value })} />
            </Field>
            {editing.currency === "GBP" && (
              <Field label="Sort code" hint="UK, e.g. 12-34-56">
                <input className="input mono" value={editing.sort_code || ""} placeholder="00-00-00"
                       onChange={(e) => setEditing({ ...editing, sort_code: e.target.value })} />
              </Field>
            )}
            {editing.currency === "GBP" && (
              <Field label="Account holder" className="span-2"
                     hint="Exactly as your bank has it — UK payers' banks check it (Confirmation of Payee). Blank = your profile name.">
                <input className="input" value={editing.account_holder || ""}
                       onChange={(e) => setEditing({ ...editing, account_holder: e.target.value })} />
              </Field>
            )}
            <Field label="IBAN" hint="Required for the QR payment code">
              <input className="input mono" value={editing.iban || ""}
                     onChange={(e) => setEditing({ ...editing, iban: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="SWIFT / BIC">
              <input className="input mono" value={editing.bic || ""}
                     onChange={(e) => setEditing({ ...editing, bic: e.target.value.toUpperCase() })} />
            </Field>
            <label className="checkbox span-2">
              <input type="checkbox" checked={editing.is_default || false}
                     onChange={(e) => setEditing({ ...editing, is_default: e.target.checked })} />
              Use as the default account
            </label>
          </div>
        </Modal>
      )}

      {deleting && (
        <Confirm
          title={`Delete "${deleting.label || deleting.iban}"?`}
          message="Invoices keep their own copy of the bank details, so existing documents are unaffected."
          onConfirm={async () => {
            await api.del(`/api/settings/bank-accounts/${deleting.id}`);
            toast("Bank account deleted.");
            onChange();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
function DataTab() {
  return (
    <>
      <div className="card mb-16">
        <div className="card__head"><h3>Export everything</h3></div>
        <div className="card__body">
          <p className="muted" style={{ marginTop: 0 }}>
            The JSON backup contains every invoice, contact and setting in a diff-friendly,
            sorted format — that's the file to commit to your GitHub backup repo.
          </p>
          <div className="btn-row">
            <button className="btn btn--primary" onClick={() => download("/api/exports/backup.json")}>
              <IconDownload /> Full backup (JSON)
            </button>
            <button className="btn" onClick={() => download("/api/exports/invoices.xlsx")}>
              <IconDownload /> Excel workbook
            </button>
            <button className="btn" onClick={() => download("/api/exports/invoices.csv")}>
              <IconDownload /> CSV
            </button>
            <button className="btn" onClick={() => download("/api/exports/pdfs.zip")}>
              <IconDownload /> All PDFs (ZIP)
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card__head"><h3>Where your data lives</h3></div>
        <div className="card__body">
          <div className="kv"><span className="kv__k">Database</span>
            <span className="kv__v mono">data/faktulibre.db</span></div>
          <div className="kv"><span className="kv__k">Import folder</span>
            <span className="kv__v mono">import-samples/</span></div>
          <div className="kv"><span className="kv__k">Uploads</span>
            <span className="kv__v mono">data/uploads/</span></div>
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
            Everything is a plain file on your machine. Run <span className="mono">./backup.sh</span> to
            write a fresh JSON export and commit the whole <span className="mono">data/</span> folder to git.
          </p>
        </div>
      </div>
    </>
  );
}
