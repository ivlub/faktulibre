/** Relative date ranges for filters. Stored in the URL by key, so "this month"
 *  stays "this month" when a bookmarked link is opened later. */

export function isoLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface Period { key: string; label: string; from?: string; to?: string }

export function resolvePeriod(key: string, now = new Date()): Period | null {
  const y = now.getFullYear();
  const m = now.getMonth();
  const q = Math.floor(m / 3);
  const range = (label: string, from: Date, to: Date): Period =>
    ({ key, label, from: isoLocal(from), to: isoLocal(to) });

  switch (key) {
    case "this_month": return range("This month", new Date(y, m, 1), new Date(y, m + 1, 0));
    case "last_month": return range("Last month", new Date(y, m - 1, 1), new Date(y, m, 0));
    case "this_quarter": return range(`Q${q + 1} ${y}`, new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0));
    case "last_quarter": {
      const start = new Date(y, q * 3 - 3, 1);
      return range(`Q${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}`, start, new Date(y, q * 3, 0));
    }
    case "this_year": return range(`${y}`, new Date(y, 0, 1), new Date(y, 11, 31));
    case "last_year": return range(`${y - 1}`, new Date(y - 1, 0, 1), new Date(y - 1, 11, 31));
    case "last_12m": return range("Last 12 months", new Date(y, m - 11, 1), new Date(y, m + 1, 0));
    case "ytd": return range(`${y} to date`, new Date(y, 0, 1), now);
  }
  const year = /^y:(\d{4})$/.exec(key);
  if (year) {
    const n = Number(year[1]);
    return range(String(n), new Date(n, 0, 1), new Date(n, 11, 31));
  }
  return null;
}

export const RELATIVE_PERIODS = [
  "this_month", "last_month", "this_quarter", "last_quarter", "ytd", "last_12m", "this_year", "last_year",
];
