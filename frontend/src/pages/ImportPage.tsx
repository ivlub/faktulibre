import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Page } from "../App";
import { IconCheck, IconImport, IconRefresh, IconWarn } from "../components/Icons";
import { Empty, ErrorBox, Loading, Modal, useAsync, useToast } from "../components/ui";
import { api } from "../lib/api";
import { formatDate, formatMoney } from "../lib/format";

interface Candidate {
  file: string; number: string; confidence: number; warnings: string[]; notes: string[];
  duplicates: string[]; duplicates_identical: boolean; needs_review: boolean;
  data: any;
}
interface ScanResult {
  folder: string; files_scanned: number; invoices_found: number;
  duplicate_files: number; candidates: Candidate[]; gaps: string[];
}

export default function ImportPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Candidate | null>(null);
  const [result, setResult] = useState<any>(null);

  const scan = useAsync(() => api.get<ScanResult>("/api/import/scan"), []);

  const candidates = scan.data?.candidates || [];
  const chosen = useMemo(
    () => selected ?? new Set(candidates.map((c) => c.file)),
    [selected, candidates]);

  const toggle = (file: string) => {
    const next = new Set(chosen);
    if (next.has(file)) next.delete(file); else next.add(file);
    setSelected(next);
  };

  const runImport = async () => {
    const payload = candidates.filter((c) => chosen.has(c.file));
    if (!payload.length) { toast("Nothing selected.", "error"); return; }
    setBusy(true);
    try {
      const response = await api.post<any>("/api/import/commit", { candidates: payload });
      setResult(response);
      toast(`Imported ${response.created_count} invoice(s).`, "good");
    } catch (err: any) {
      toast(err.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  if (scan.loading) return <Page title="Import PDFs"><Loading label="Reading PDFs…" /></Page>;
  if (scan.error) return <Page title="Import PDFs"><ErrorBox message={scan.error} /></Page>;

  const summary = scan.data!;
  const reviewCount = candidates.filter((c) => c.needs_review).length;

  return (
    <Page
      title="Import PDFs"
      subtitle={`Reading from ${summary.folder}`}
      actions={
        <div className="btn-row">
          <button className="btn" onClick={() => { setSelected(null); scan.reload(); }}>
            <IconRefresh /> Rescan
          </button>
          <button className="btn btn--primary" onClick={runImport} disabled={busy || !chosen.size}>
            <IconImport /> {busy ? "Importing…" : `Import ${chosen.size} invoice(s)`}
          </button>
        </div>
      }
    >
      {!candidates.length ? (
        <div className="card"><div className="card__body">
          <Empty
            icon="📥"
            title="No PDFs found"
            hint={`Drop your Fakturoid PDFs into ${summary.folder} (subfolders are read too), then hit Rescan.`}
          />
        </div></div>
      ) : (
        <>
          <div className="grid grid--stats mb-16">
            <div className="stat">
              <div className="stat__label">Files scanned</div>
              <div className="stat__value num">{summary.files_scanned}</div>
              <div className="stat__foot muted">{summary.invoices_found} unique invoice numbers</div>
            </div>
            <div className="stat">
              <div className="stat__label">Duplicates collapsed</div>
              <div className="stat__value num">{summary.duplicate_files}</div>
              <div className="stat__foot muted">same number, kept the best copy</div>
            </div>
            <div className="stat">
              <div className="stat__label">Needs a look</div>
              <div className="stat__value num">{reviewCount}</div>
              <div className="stat__foot muted">{reviewCount ? "check before importing" : "everything parsed cleanly"}</div>
            </div>
            <div className="stat">
              <div className="stat__label">Numbering gaps</div>
              <div className="stat__value num">{summary.gaps.length}</div>
              <div className="stat__foot muted">
                {summary.gaps.length ? summary.gaps.slice(0, 5).join(", ") : "sequence is complete"}
              </div>
            </div>
          </div>

          {summary.gaps.length > 0 && (
            <div className="alert alert--info">
              <IconWarn />
              <div>
                <b>Missing invoice numbers:</b> {summary.gaps.join(", ")}.
                These weren't in the folder — either they were never issued, or those PDFs are elsewhere.
              </div>
            </div>
          )}

          <div className="card">
            <div className="card__head">
              <h3>Parsed invoices</h3>
              <button className="btn btn--sm btn--ghost"
                onClick={() => setSelected(chosen.size === candidates.length
                  ? new Set() : new Set(candidates.map((c) => c.file)))}>
                {chosen.size === candidates.length ? "Deselect all" : "Select all"}
              </button>
            </div>
            <div className="card__body card__body--flush">
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }} />
                      <th>Number</th><th>Client</th><th>Issued</th>
                      <th className="right">Total</th><th>Quality</th><th style={{ width: 70 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {candidates.map((row) => {
                      const client = row.data?.client?.name || "—";
                      const confident = row.confidence >= 0.95 && !row.warnings.length;
                      return (
                        <tr key={row.file}>
                          <td>
                            <input type="checkbox" checked={chosen.has(row.file)}
                                   onChange={() => toggle(row.file)}
                                   style={{ width: 16, height: 16, accentColor: "var(--accent)" }} />
                          </td>
                          <td className="mono nowrap">
                            {row.number}
                            {row.duplicates.length > 0 && (
                              <span className="badge badge--neutral" style={{ marginLeft: 6, fontSize: 10 }}
                                    title={`Also found in: ${row.duplicates.join(", ")}`}>
                                +{row.duplicates.length} dup
                              </span>
                            )}
                          </td>
                          <td>{client}</td>
                          <td className="nowrap muted">{formatDate(row.data?.issue_date)}</td>
                          <td className="right num nowrap">
                            {row.data?.total != null
                              ? formatMoney(row.data.total, row.data.currency || "CZK", 0) : "—"}
                          </td>
                          <td>
                            {confident
                              ? <span className="badge badge--paid"><IconCheck width={12} height={12} /> Clean</span>
                              : <span className="badge badge--warn">
                                  <IconWarn width={12} height={12} /> {Math.round(row.confidence * 100)}%
                                </span>}
                          </td>
                          <td>
                            <button className="btn btn--sm btn--ghost" onClick={() => setDetail(row)}>
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {detail && (
        <Modal title={`${detail.number} — parsed data`} onClose={() => setDetail(null)} wide
               footer={<button className="btn" onClick={() => setDetail(null)}>Close</button>}>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
            Source file: <span className="mono">{detail.file}</span>
            {detail.duplicates.length > 0 && (
              <div style={{ marginTop: 4 }}>
                Duplicates {detail.duplicates_identical ? "(identical content)" : "(differing content!)"}:{" "}
                <span className="mono">{detail.duplicates.join(", ")}</span>
              </div>
            )}
          </div>
          {detail.warnings.length > 0 && (
            <div className="alert alert--warn">
              <IconWarn />
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {detail.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            </div>
          )}
          {detail.notes?.length > 0 && (
            <div className="alert alert--info">
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {detail.notes.map((n) => <li key={n}>{n}</li>)}
              </ul>
            </div>
          )}
          <pre style={{
            background: "var(--surface-sunk)", padding: 14, borderRadius: 8, overflow: "auto",
            fontSize: 12, maxHeight: 420, margin: 0,
          }}>
            {JSON.stringify(detail.data, null, 2)}
          </pre>
        </Modal>
      )}

      {result && (
        <Modal title="Import finished" onClose={() => setResult(null)}
               footer={<>
                 <button className="btn" onClick={() => setResult(null)}>Stay here</button>
                 <button className="btn btn--primary" onClick={() => navigate("/")}>Go to dashboard</button>
               </>}>
          <div className="alert alert--good"><IconCheck /> Created {result.created_count} invoice(s).</div>
          {result.skipped_count > 0 && (
            <div className="alert alert--info">
              Skipped {result.skipped_count} that were already in the database.
            </div>
          )}
          {result.errors?.length > 0 && (
            <div className="alert alert--error">
              <IconWarn />
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {result.errors.map((e: any, i: number) => <li key={i}>{e.file}: {e.error}</li>)}
              </ul>
            </div>
          )}
        </Modal>
      )}
    </Page>
  );
}
