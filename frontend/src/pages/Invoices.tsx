import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Page } from "../App";
import { IconArrowDown, IconArrowUp, IconDownload, IconFilter, IconPlus, IconSearch, IconX } from "../components/Icons";
import { Empty, ErrorBox, Field, Loading, StatusBadge, useAsync } from "../components/ui";
import { api, download, InvoiceFacets, InvoiceListRow, InvoiceSummary } from "../lib/api";
import { COUNTRY_NAME, formatDate, formatMoney, statusOf } from "../lib/format";
import { RELATIVE_PERIODS, resolvePeriod } from "../lib/periods";

const STATUS_CHIPS = [
  { key: "issued", label: "Open" },
  { key: "overdue", label: "Overdue" },
  { key: "paid", label: "Paid" },
  { key: "draft", label: "Draft" },
  { key: "cancelled", label: "Cancelled" },
];
const STATUS_NAMES: Record<string, string> = {
  issued: "Open", overdue: "Overdue", paid: "Paid", draft: "Draft", cancelled: "Cancelled",
  issued_not_due: "Not due yet", open: "Open",
};
const REGION_CHIPS = [
  { key: "domestic", label: "Czech" },
  { key: "eu", label: "EU" },
  { key: "non_eu", label: "Outside EU" },
];
const PERIOD_NAMES: Record<string, string> = {
  this_month: "This month", last_month: "Last month", this_quarter: "This quarter",
  last_quarter: "Last quarter", ytd: "Year to date", last_12m: "Last 12 months",
  this_year: "This year", last_year: "Last year",
};

/** Keys that narrow the rows; sort/dir only reorder them. */
const FILTER_KEYS = ["q", "period", "year", "date_from", "date_to", "status", "contact_id", "currency",
                     "region", "country", "source", "reverse_charge", "min_czk", "max_czk"];

const list = (value: string | null) => (value ? value.split(",").filter(Boolean) : []);

export default function Invoices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);

  const facets = useAsync(() => api.get<InvoiceFacets>("/api/invoices/facets"), []);

  // Older links use ?year=2025; treat that as the period "y:2025".
  const period = params.get("period") || (params.get("year") ? `y:${params.get("year")}` : "");
  const statuses = list(params.get("status")).filter((s) => s !== "all");
  const currencies = list(params.get("currency"));
  const regions = list(params.get("region"));
  const contactIds = list(params.get("contact_id"));
  const sort = params.get("sort") || "issue_date";
  const dir = params.get("dir") || "desc";

  const [search, setSearch] = useState(params.get("q") || "");
  const [minCzk, setMinCzk] = useState(params.get("min_czk") || "");
  const [maxCzk, setMaxCzk] = useState(params.get("max_czk") || "");
  const advancedActive = ["currency", "region", "country", "source", "reverse_charge", "min_czk", "max_czk"]
    .some((key) => params.get(key));
  const [showMore, setShowMore] = useState(advancedActive);

  // Keep the inputs in step when the URL changes underneath them (chip removal, back button).
  useEffect(() => { setSearch(params.get("q") || ""); }, [params.get("q")]);
  useEffect(() => { setMinCzk(params.get("min_czk") || ""); }, [params.get("min_czk")]);
  useEffect(() => { setMaxCzk(params.get("max_czk") || ""); }, [params.get("max_czk")]);

  // "/" jumps to the search box, as in most list UIs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const toggle = (key: string, current: string[], value: string) => {
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    update({ [key]: next.join(",") || null });
  };

  const setPeriod = (value: string) => {
    if (value === "custom") {
      const resolved = resolvePeriod(period);
      update({ period: "custom", year: null,
               date_from: params.get("date_from") || resolved?.from || null,
               date_to: params.get("date_to") || resolved?.to || null });
    } else {
      update({ period: value || null, year: null, date_from: null, date_to: null });
    }
  };

  /** The query the API sees: relative periods resolved to concrete dates. */
  const filterQuery = useMemo(() => {
    const out = new URLSearchParams();
    for (const key of FILTER_KEYS) {
      const value = params.get(key);
      if (value && !["period", "year", "date_from", "date_to"].includes(key)) out.set(key, value);
    }
    if (period === "custom") {
      if (params.get("date_from")) out.set("date_from", params.get("date_from")!);
      if (params.get("date_to")) out.set("date_to", params.get("date_to")!);
    } else if (period) {
      const resolved = resolvePeriod(period);
      if (resolved?.from) out.set("date_from", resolved.from);
      if (resolved?.to) out.set("date_to", resolved.to);
    }
    return out.toString();
  }, [params, period]);

  const listQuery = `${filterQuery}${filterQuery ? "&" : ""}sort=${sort}&dir=${dir}&limit=5000`;
  const invoices = useAsync(() => api.get<InvoiceListRow[]>(`/api/invoices?${listQuery}`), [listQuery]);
  const summary = useAsync(() => api.get<InvoiceSummary>(`/api/invoices/summary?${filterQuery}`), [filterQuery]);

  const clientName = (id: string) =>
    facets.data?.clients.find((c) => String(c.contact_id) === id)?.name || `Client #${id}`;

  /* ----- active filter chips ----- */
  const chips: { label: string; clear: () => void }[] = [];
  if (params.get("q")) chips.push({ label: `“${params.get("q")}”`, clear: () => update({ q: null }) });
  if (period && period !== "custom") {
    chips.push({ label: PERIOD_NAMES[period] || resolvePeriod(period)?.label || period,
                 clear: () => setPeriod("") });
  }
  if (period === "custom" && (params.get("date_from") || params.get("date_to"))) {
    chips.push({ label: `${formatDate(params.get("date_from"))} – ${formatDate(params.get("date_to"))}`,
                 clear: () => setPeriod("") });
  }
  statuses.forEach((s) => chips.push({ label: STATUS_NAMES[s] || s, clear: () => toggle("status", statuses, s) }));
  contactIds.forEach((id) => chips.push({ label: clientName(id), clear: () => toggle("contact_id", contactIds, id) }));
  currencies.forEach((c) => chips.push({ label: c, clear: () => toggle("currency", currencies, c) }));
  regions.forEach((r) => chips.push({
    label: REGION_CHIPS.find((x) => x.key === r)?.label || r, clear: () => toggle("region", regions, r) }));
  list(params.get("country")).forEach((c) => chips.push({
    label: COUNTRY_NAME[c] || c, clear: () => toggle("country", list(params.get("country")), c) }));
  if (params.get("source")) chips.push({ label: params.get("source") === "imported" ? "Imported" : "Created here",
                                        clear: () => update({ source: null }) });
  if (params.get("reverse_charge")) chips.push({
    label: params.get("reverse_charge") === "true" ? "Reverse charge" : "No reverse charge",
    clear: () => update({ reverse_charge: null }) });
  if (params.get("min_czk")) chips.push({ label: `≥ ${formatMoney(params.get("min_czk"), "CZK", 0)}`,
                                         clear: () => update({ min_czk: null }) });
  if (params.get("max_czk")) chips.push({ label: `≤ ${formatMoney(params.get("max_czk"), "CZK", 0)}`,
                                         clear: () => update({ max_czk: null }) });

  const clearAll = () => {
    const next = new URLSearchParams();
    if (params.get("sort")) next.set("sort", params.get("sort")!);
    if (params.get("dir")) next.set("dir", params.get("dir")!);
    setParams(next, { replace: true });
  };

  const sortBy = (key: string) => {
    if (sort === key) update({ dir: dir === "desc" ? "asc" : "desc" });
    else update({ sort: key, dir: ["client", "number"].includes(key) ? "asc" : "desc" });
  };
  const Th = ({ k, label, right }: { k: string; label: string; right?: boolean }) => (
    <th className={`sortable${right ? " right" : ""}${sort === k ? " sorted" : ""}`} onClick={() => sortBy(k)}
        aria-sort={sort === k ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      {label}
      {sort === k && (dir === "asc"
        ? <IconArrowUp width={11} height={11} /> : <IconArrowDown width={11} height={11} />)}
    </th>
  );

  const s = summary.data;
  const years = facets.data?.years || [];

  return (
    <Page
      title="Invoices"
      subtitle={s
        ? `${s.count} invoice${s.count === 1 ? "" : "s"} · ${formatMoney(s.total_czk, "CZK", 0)}${chips.length ? " (filtered)" : ""}`
        : undefined}
      actions={
        <div className="btn-row">
          <button className="btn" title="Export exactly the rows shown"
                  onClick={() => download(`/api/exports/invoices.xlsx?${filterQuery}`)}>
            <IconDownload /> Excel
          </button>
          <button className="btn" title="Export exactly the rows shown"
                  onClick={() => download(`/api/exports/invoices.csv?${filterQuery}`)}>
            <IconDownload /> CSV
          </button>
          <button className="btn btn--primary" onClick={() => navigate("/invoices/new")}>
            <IconPlus /> New invoice
          </button>
        </div>
      }
    >
      <div className="filters">
        <Field label="Search" className="field--grow">
          <form onSubmit={(e) => { e.preventDefault(); update({ q: search.trim() || null }); }}
                style={{ position: "relative" }}>
            <IconSearch className="muted" style={{ position: "absolute", left: 10, top: 9 }} />
            <input ref={searchRef} className="input" style={{ paddingLeft: 34 }} value={search}
              placeholder="Number, client, item, IČO, reference, note…   ( / )"
              onChange={(e) => setSearch(e.target.value)}
              onBlur={() => { if ((params.get("q") || "") !== search.trim()) update({ q: search.trim() || null }); }} />
          </form>
        </Field>
        <Field label="Period">
          <select className="select" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">All time</option>
            <optgroup label="Relative">
              {RELATIVE_PERIODS.map((key) => <option key={key} value={key}>{PERIOD_NAMES[key]}</option>)}
            </optgroup>
            <optgroup label="Year">
              {years.map((y) => <option key={y} value={`y:${y}`}>{y}</option>)}
            </optgroup>
            <option value="custom">Custom range…</option>
          </select>
        </Field>
        {period === "custom" && (
          <>
            <Field label="From">
              <input type="date" className="input" value={params.get("date_from") || ""}
                     onChange={(e) => update({ date_from: e.target.value || null })} />
            </Field>
            <Field label="To">
              <input type="date" className="input" value={params.get("date_to") || ""}
                     onChange={(e) => update({ date_to: e.target.value || null })} />
            </Field>
          </>
        )}
        <Field label="Client">
          <select className="select" value={contactIds.length === 1 ? contactIds[0] : contactIds.length ? "multi" : ""}
                  onChange={(e) => update({ contact_id: e.target.value === "multi" ? params.get("contact_id") : e.target.value || null })}>
            <option value="">All clients</option>
            {contactIds.length > 1 && <option value="multi">{contactIds.length} clients</option>}
            {facets.data?.clients.map((c) => <option key={c.contact_id} value={c.contact_id}>{c.name}</option>)}
          </select>
        </Field>
        <button className={`btn${showMore ? " btn--active" : ""}`} onClick={() => setShowMore((v) => !v)}
                style={{ alignSelf: "flex-end" }}>
          <IconFilter /> More filters
        </button>
      </div>

      <div className="chip-row mb-12">
        <span className="chip-row__label">Status</span>
        {STATUS_CHIPS.map((chip) => (
          <button key={chip.key} className={`chip${statuses.includes(chip.key) ? " chip--on" : ""}`}
                  onClick={() => toggle("status", statuses, chip.key)}>
            {chip.label}
          </button>
        ))}
      </div>

      {showMore && (
        <div className="card mb-16">
          <div className="card__body filter-panel">
            <div>
              <div className="filter-panel__label">Currency</div>
              <div className="chip-row">
                {(facets.data?.currencies || []).map((code) => (
                  <button key={code} className={`chip${currencies.includes(code) ? " chip--on" : ""}`}
                          onClick={() => toggle("currency", currencies, code)}>{code}</button>
                ))}
              </div>
            </div>
            <div>
              <div className="filter-panel__label">Client location</div>
              <div className="chip-row">
                {REGION_CHIPS.map((chip) => (
                  <button key={chip.key} className={`chip${regions.includes(chip.key) ? " chip--on" : ""}`}
                          onClick={() => toggle("region", regions, chip.key)}>{chip.label}</button>
                ))}
              </div>
            </div>
            <div>
              <div className="filter-panel__label">Country</div>
              <div className="chip-row">
                {(facets.data?.countries || []).map((code) => {
                  const on = list(params.get("country")).includes(code);
                  return (
                    <button key={code} className={`chip${on ? " chip--on" : ""}`} title={COUNTRY_NAME[code] || code}
                            onClick={() => toggle("country", list(params.get("country")), code)}>{code}</button>
                  );
                })}
              </div>
            </div>
            <Field label="Amount in CZK">
              <form className="flex gap-8 items-center"
                    onSubmit={(e) => { e.preventDefault(); update({ min_czk: minCzk || null, max_czk: maxCzk || null }); }}>
                <input className="input" inputMode="decimal" placeholder="min" value={minCzk} style={{ flex: 1, minWidth: 0 }}
                       onChange={(e) => setMinCzk(e.target.value)}
                       onBlur={() => update({ min_czk: minCzk || null })} />
                <span className="muted">–</span>
                <input className="input" inputMode="decimal" placeholder="max" value={maxCzk} style={{ flex: 1, minWidth: 0 }}
                       onChange={(e) => setMaxCzk(e.target.value)}
                       onBlur={() => update({ max_czk: maxCzk || null })} />
              </form>
            </Field>
            <Field label="Origin">
              <select className="select" value={params.get("source") || ""}
                      onChange={(e) => update({ source: e.target.value || null })}>
                <option value="">Any</option>
                <option value="manual">Created here</option>
                <option value="imported">Imported from PDF</option>
              </select>
            </Field>
            <Field label="Reverse charge">
              <select className="select" value={params.get("reverse_charge") || ""}
                      onChange={(e) => update({ reverse_charge: e.target.value || null })}>
                <option value="">Any</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </Field>
          </div>
        </div>
      )}

      {chips.length > 0 && (
        <div className="chip-row mb-16">
          <span className="chip-row__label">Filtered by</span>
          {chips.map((chip) => (
            <span key={chip.label} className="chip chip--on chip--removable">
              {chip.label}
              <button aria-label={`Remove ${chip.label}`} onClick={chip.clear}><IconX width={12} height={12} /></button>
            </span>
          ))}
          <button className="btn btn--sm btn--ghost" onClick={clearAll}>Clear all</button>
        </div>
      )}

      {s && s.count > 0 && (
        <div className="summary-strip mb-16">
          <div className="summary-strip__cell">
            <div className="summary-strip__label">Invoiced</div>
            <div className="summary-strip__value num">{formatMoney(s.total_czk, "CZK", 0)}</div>
            <div className="summary-strip__foot">
              {s.counted} invoice{s.counted === 1 ? "" : "s"} · {s.client_count} client{s.client_count === 1 ? "" : "s"}
              {s.cancelled_count > 0 && ` · ${s.cancelled_count} cancelled excluded`}
            </div>
          </div>
          <div className="summary-strip__cell">
            <div className="summary-strip__label">Paid</div>
            <div className="summary-strip__value num text-good">{formatMoney(s.paid_czk, "CZK", 0)}</div>
            <div className="summary-strip__foot">
              {s.paid_count} invoice{s.paid_count === 1 ? "" : "s"}
              {s.average_days_to_payment != null && ` · ~${s.average_days_to_payment} days to pay`}
            </div>
          </div>
          <div className="summary-strip__cell">
            <div className="summary-strip__label">Open</div>
            <div className="summary-strip__value num">{formatMoney(s.open_czk, "CZK", 0)}</div>
            <div className="summary-strip__foot">
              {s.overdue_count > 0
                ? <button className="link-button text-bad" onClick={() => update({ status: "overdue" })}>
                    {formatMoney(s.overdue_czk, "CZK", 0)} overdue ({s.overdue_count})
                  </button>
                : `${s.open_count} awaiting payment`}
            </div>
          </div>
          <div className="summary-strip__cell">
            <div className="summary-strip__label">Average invoice</div>
            <div className="summary-strip__value num">{formatMoney(s.average_czk, "CZK", 0)}</div>
            <div className="summary-strip__foot">largest {formatMoney(s.largest_czk, "CZK", 0)}</div>
          </div>
          {s.currencies.length > 1 && (
            <div className="summary-strip__cell summary-strip__cell--wide">
              <div className="summary-strip__label">By currency</div>
              <div className="currency-split">
                {s.currencies.map((c) => (
                  <button key={c.currency} className="currency-split__item" title="Filter by this currency"
                          onClick={() => update({ currency: c.currency })}>
                    <b>{formatMoney(c.amount, c.currency, 0)}</b>
                    <span className="muted"> · {c.count}×</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="card__body card__body--flush">
          {invoices.error && <div style={{ padding: 18 }}><ErrorBox message={invoices.error} /></div>}
          {invoices.loading && !invoices.data ? <Loading /> : (invoices.data?.length ? (
            <div className="table-wrap" style={{ opacity: invoices.loading ? 0.6 : 1 }}>
              <table className="data">
                <thead>
                  <tr>
                    <Th k="number" label="Number" />
                    <Th k="client" label="Client" />
                    <Th k="issue_date" label="Issued" />
                    <Th k="due_date" label="Due" />
                    <Th k="total" label="Total" right />
                    <Th k="total_czk" label="CZK" right />
                    <Th k="status" label="Status" />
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
                        {row.client_country_code && row.client_country_code !== "CZ" && (
                          <span className="muted" style={{ marginLeft: 6, fontSize: 11 }}>{row.client_country_code}</span>
                        )}
                      </td>
                      <td className="nowrap muted">{formatDate(row.issue_date)}</td>
                      <td className="nowrap">
                        <div className="muted">{formatDate(row.due_date)}</div>
                        <DueHint row={row} />
                      </td>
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
              hint="Try removing a filter, or create a new invoice."
              action={chips.length ? <button className="btn" onClick={clearAll}>Clear all filters</button> : undefined}
            />
          ))}
        </div>
      </div>
    </Page>
  );
}

function DueHint({ row }: { row: InvoiceListRow }) {
  if (row.status === "paid" && row.days_to_payment != null && row.days_to_payment >= 0) {
    return <div className="cell-hint">paid in {row.days_to_payment} d</div>;
  }
  if (row.status !== "issued" || row.days_overdue == null) return null;
  if (row.days_overdue > 0) return <div className="cell-hint text-bad">{row.days_overdue} d overdue</div>;
  if (row.days_overdue === 0) return <div className="cell-hint text-warn">due today</div>;
  return <div className="cell-hint">in {-row.days_overdue} d</div>;
}
