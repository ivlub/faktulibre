# FaktuLibre

Self-hosted invoicing for freelancers and one-person businesses. Issues invoices
at home and abroad, renders them as PDFs with payment QR codes, and reports
across years. Built around Czech requirements (IČO/DIČ, ARES, ČNB rates, QR
platba) but usable anywhere.

Python (FastAPI) + React, one SQLite file, one container. Your data never
leaves your machine — there is no account, no cloud, no telemetry.

---

## Quick start

```bash
git clone https://github.com/<you>/faktulibre.git
cd faktulibre
docker compose up -d
```

Open **http://localhost:8080** and fill in Settings → Company. That's it.

Docker isn't ceremony here: the PDFs render through WeasyPrint, which needs the
Pango/Cairo font stack. The image carries it so your host stays clean —
especially on Windows. To run without Docker (you'll need those libraries
locally), use `./run-local.sh`.

Want to see it populated before entering anything real?

```bash
docker compose exec faktulibre python -m app.scripts.seed_demo
```

That creates fictional clients and a few years of invoices. `--reset` clears
them again.

---

## Features

**Invoicing**
- Any currency, four document languages (CS / EN / SK / DE)
- Line items with quantity, unit and unit price
- **EU reverse charge**, offered only for EU business clients outside your own
  country, printed with the Art. 196 wording
- Foreign-currency invoices converted to CZK at the **ČNB rate** for the issue
  date, cached locally and overridable per invoice
- Automatic numbering with a configurable pattern that restarts each year
- VAT modes: not registered, identified person, VAT payer

**PDFs**
- Rendered from HTML/CSS, so the layout is designed rather than drawn box by box
- **QR payments**: SPAYD for CZK (read by Czech banking apps) and EPC/SEPA for
  EUR. Czech IBANs are derived from the domestic account number automatically
- Your logo, accent colour and footer notes

**Clients**
- Unlimited contacts with per-client defaults (currency, language, terms, usual
  rate and line description)
- One-click fill from the Czech **ARES** registry by IČO
- Deleting a client that has invoices archives it instead, so history survives

**Finding invoices**
- Filter by period (this month, last quarter, last 12 months, any year or a
  custom range), status, client, currency, client location, country, amount,
  origin and reverse charge — every filter lives in the URL, so views can be
  bookmarked
- Search also matches line items, IČO / VAT numbers and order numbers
- Sortable columns, a live summary of the filtered rows (invoiced, paid, open,
  overdue, per-currency totals), and Excel/CSV exports of exactly those rows

**Insights**
- Dashboard callouts: overdue and soon-due invoices, pace vs. last year, new,
  quiet and lapsed clients, late payers, concentration and currency exposure
- Czech VAT registration threshold tracker for non-payers, with a year-end
  projection

**Reports**
- Monthly income: averages, run rate, invoiced vs. received, seasonality
- Revenue by year with year-on-year change; month-by-month and by quarter
  across any years
- Two-year comparison down to per-client movement
- Per-client stage (new / active / quiet / inactive), billing rhythm, payment
  speed and lateness, and a revenue trend
- Currency split and domestic / EU / non-EU split, per year or all time
- Receivables ageing and average days-to-payment

**Import from Fakturoid**
- Reads invoice PDFs exported from [Fakturoid](https://www.fakturoid.cz),
  across several template generations, Czech and English, any currency
- Extracts client, address, IČO/DIČ, dates, reference, bank details, line items,
  totals and exchange rate — and creates the contacts for you
- Collapses duplicate downloads and reports gaps in your numbering
- Nothing is written until you review the parse and confirm

Drop PDFs into `./import-samples/` (git-ignored) and open **Import PDFs**.

**Exports**
- Excel workbook, CSV, all PDFs as a ZIP, and a diff-stable JSON backup

---

## Your data

Everything lives in `./data`, which is **git-ignored in this repository**:

```
data/faktulibre.db      the database
data/backups/           JSON snapshots
data/logo/              your logo
data/invoices/          generated PDFs
```

### Backing it up

`./backup.sh` writes a dated JSON export plus a stable `latest.json`.

If you want those snapshots in git, push them to a **separate private
repository** — never to your fork of this one. Point a private repo at `data/`
and keep this checkout for code only. Before any push to a public remote:

```bash
./scripts/check-no-private-data.sh
```

It scans the working tree, the index and the whole history for databases, PDFs,
`data/` files and anything shaped like an IBAN or bank account, and exits
non-zero if it finds any.

To also check for your own name, tax number and clients, create a local list:

```bash
cp .private-patterns.example .private-patterns
# add one fixed string per line
```

`.private-patterns` is git-ignored and never leaves your machine. The checker
itself contains no personal data on purpose — a checker that hardcoded the
strings it looks for would publish them the moment the repo went public.

To run it automatically on every push:

```bash
git config core.hooksPath .githooks
```

> Git history is effectively permanent. If a database or invoice PDF ever lands
> in a public repo, rewriting history is not a reliable fix — rotate anything
> secret and start a fresh repository.

---

## Layout

```
backend/app/
  main.py            app entry, serves the API and the built SPA
  models.py          SQLModel tables
  routers/           settings · contacts · invoices · reports · exports · imports
  services/
    pdf_import.py    the Fakturoid PDF parser
    importer.py      batch scan, dedup, gap detection, commit
    pdf.py           HTML → PDF rendering
    qr.py            SPAYD and EPC payment codes
    fx.py            ČNB exchange rates
    totals.py        money maths (all Decimal)
  templates/
    invoice.html     the invoice design
frontend/src/
  pages/             Dashboard · Invoices · Editor · Detail · Contacts · Reports · Import · Settings
  components/        UI primitives, icons, chart helpers
```

Money is stored as scaled integers through a custom SQLAlchemy type, so amounts
are exact decimals and never round-trip through a float.

API docs (interactive): **http://localhost:8080/docs**

---

## Contributing

Issues and pull requests welcome. Two rules:

1. **Never commit real invoice data**, yours or anyone else's — use
   `app.scripts.seed_demo` for fixtures.
2. Run `./scripts/check-no-private-data.sh` before you push.

---

## Disclaimer

This is invoicing software, not tax advice. VAT rules — reverse charge and
registration thresholds in particular — depend on your situation and country.
Check with an accountant before relying on what it prints.

## License

MIT — see [LICENSE](LICENSE).
