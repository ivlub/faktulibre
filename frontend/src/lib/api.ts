export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData
      ? init?.headers
      : { "Content-Type": "application/json", ...(init?.headers || {}) },
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (body?.detail) {
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      /* response had no JSON body */
    }
    throw new ApiError(detail, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  get:  <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  put:  <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  del:  <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", body: form }),
};

/** Trigger a browser download for an export endpoint. */
export function download(path: string) {
  const link = document.createElement("a");
  link.href = path;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/* ---------------- shared types ---------------- */
export interface Money { toString(): string }

export interface InvoiceListRow {
  id: number; number: string; client_name: string; contact_id: number | null;
  issue_date: string; due_date: string; currency: string;
  total: string; total_czk: string; status: string; paid_on: string | null;
  source: string; reverse_charge: boolean; show_czk_total: boolean; client_country_code: string; is_overdue: boolean;
  /** Issued invoices only: positive = days past due, negative = days left. */
  days_overdue?: number | null;
  days_to_payment?: number | null;
}

export interface InvoiceSummary {
  count: number; counted: number; cancelled_count: number;
  total_czk: string; paid_czk: string; paid_count: number;
  open_czk: string; open_count: number; overdue_czk: string; overdue_count: number;
  draft_count: number; average_czk: string; largest_czk: string;
  average_days_to_payment: number | null; client_count: number;
  first_issue_date: string | null; last_issue_date: string | null;
  currencies: { currency: string; amount: string; amount_czk: string; count: number }[];
}

export interface InvoiceFacets {
  currencies: string[]; countries: string[]; years: number[];
  clients: { contact_id: number; name: string }[];
}

export interface Insight {
  kind: "good" | "warn" | "bad" | "info"; title: string; detail: string; link: string | null;
}

export interface VatThreshold {
  year: number; threshold_czk: string; immediate_threshold_czk: string;
  turnover_czk: string; domestic_czk: string; projected_czk: string;
  used_pct: number; projected_pct: number;
}

export interface InsightsData { generated_on: string; cards: Insight[]; vat_threshold: VatThreshold | null }

export interface InvoiceItem {
  id?: number; name: string; quantity: string; unit: string;
  unit_price: string; vat_rate: string; total: string;
}

export interface Invoice extends InvoiceListRow {
  variable_symbol: string; order_number: string; taxable_date: string | null;
  exchange_rate: string; language: string; bank_account_id: number | null;
  bank_account_number: string; bank_sort_code: string; bank_account_holder: string; bank_iban: string; bank_bic: string; bank_name: string;
  payment_method: string; vat_mode: string;
  subtotal: string; vat_total: string;
  client_street: string; client_street2: string; client_city: string; client_zip: string;
  client_ico: string; client_dic: string; client_vat_id: string;
  note: string; footer_note: string; items: InvoiceItem[];
  import_filename: string; import_confidence: number | null; import_warnings: string;
}

export interface Contact {
  id: number; name: string; street: string; street2: string; city: string; zip: string;
  country_code: string; ico: string; dic: string; vat_id: string;
  email: string; phone: string; web: string; note: string;
  default_currency: string; default_due_days: number | null; default_language: string;
  default_unit_price: string | null; default_item_name: string;
  archived: boolean; invoice_count: number; revenue_czk: string;
}

export interface BankAccount {
  id: number; label: string; currency: string; account_number: string; bank_code: string; sort_code: string; account_holder: string;
  bank_name: string; iban: string; bic: string; is_default: boolean; archived: boolean;
  sort_order: number;
}

export interface Profile {
  id: number; name: string; street: string; city: string; zip: string; country_code: string;
  ico: string; dic: string; vat_mode: string; email: string; phone: string; web: string;
  logo_filename: string; accent_color: string;
  register_note_cs: string; register_note_en: string;
  non_vat_note_cs: string; non_vat_note_en: string;
  footer_note_cs: string; footer_note_en: string;
  default_currency: string; default_due_days: number; default_language: string; default_unit: string;
  number_pattern: string; variable_symbol_pattern: string;
}
