const CURRENCY_SYMBOL: Record<string, string> = {
  CZK: "Kč", EUR: "€", USD: "$", GBP: "£", PLN: "zł", CHF: "CHF",
};

export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = typeof value === "number" ? value : parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Czech-style grouping: 1 234 567,89 */
export function formatNumber(value: string | number | null | undefined, decimals = 2): string {
  const n = toNumber(value);
  return n.toLocaleString("cs-CZ", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatMoney(
  value: string | number | null | undefined,
  currency = "CZK",
  decimals = 2,
): string {
  return `${formatNumber(value, decimals)} ${CURRENCY_SYMBOL[currency] || currency}`;
}

/** Compact form for chart axes and tiles: 1,2 mil. / 340 tis. */
export function formatCompact(value: string | number | null | undefined, currency?: string): string {
  const n = toNumber(value);
  const abs = Math.abs(n);
  const suffix = currency ? ` ${CURRENCY_SYMBOL[currency] || currency}` : "";
  if (abs >= 1_000_000) return `${(n / 1_000_000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} mil.${suffix}`;
  if (abs >= 10_000) return `${Math.round(n / 1000).toLocaleString("cs-CZ")} tis.${suffix}`;
  return `${n.toLocaleString("cs-CZ", { maximumFractionDigits: 0 })}${suffix}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });
}

export function formatDateShort(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("cs-CZ", { day: "numeric", month: "short" });
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(iso);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000);
}

export const MONTHS_CS = ["Led", "Úno", "Bře", "Dub", "Kvě", "Čvn", "Čvc", "Srp", "Zář", "Říj", "Lis", "Pro"];

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", issued: "Issued", paid: "Paid", cancelled: "Cancelled", overdue: "Overdue",
};

export function statusOf(row: { status: string; is_overdue?: boolean }): string {
  return row.is_overdue && row.status === "issued" ? "overdue" : row.status;
}

export const COUNTRY_NAME: Record<string, string> = {
  CZ: "Czech Republic", SK: "Slovakia", DE: "Germany", AT: "Austria", PL: "Poland",
  NL: "Netherlands", BE: "Belgium", FR: "France", IT: "Italy", ES: "Spain", PT: "Portugal",
  IE: "Ireland", SE: "Sweden", DK: "Denmark", FI: "Finland", NO: "Norway", HU: "Hungary",
  RO: "Romania", BG: "Bulgaria", HR: "Croatia", SI: "Slovenia", EE: "Estonia", LV: "Latvia",
  LT: "Lithuania", LU: "Luxembourg", GR: "Greece", CY: "Cyprus", MT: "Malta", CH: "Switzerland",
  GB: "United Kingdom", US: "United States", CA: "Canada", AU: "Australia", UA: "Ukraine",
};

export const EU_COUNTRIES = new Set([
  "AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU",
  "MT","NL","PL","PT","RO","SK","SI","ES","SE",
]);

export const CURRENCIES = ["CZK", "EUR", "USD", "GBP", "PLN", "CHF"];

/** Categorical chart slots, in the fixed validated order. */
export const SERIES = ["var(--s1)","var(--s2)","var(--s3)","var(--s4)",
                       "var(--s5)","var(--s6)","var(--s7)","var(--s8)"];
