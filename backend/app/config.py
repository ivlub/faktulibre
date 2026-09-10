from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent.parent

DATA_DIR = Path(os.getenv("FAKTULIBRE_DATA", PROJECT_ROOT / "data")).resolve()
IMPORT_DIR = Path(os.getenv("FAKTULIBRE_IMPORT", PROJECT_ROOT / "import-samples")).resolve()

DB_PATH = DATA_DIR / "faktulibre.db"
PDF_DIR = DATA_DIR / "invoices"
UPLOAD_DIR = DATA_DIR / "uploads"
LOGO_DIR = DATA_DIR / "logo"
BACKUP_DIR = DATA_DIR / "backups"

for _d in (DATA_DIR, PDF_DIR, UPLOAD_DIR, LOGO_DIR, BACKUP_DIR, IMPORT_DIR):
    _d.mkdir(parents=True, exist_ok=True)

TEMPLATE_DIR = BASE_DIR / "templates"
STATIC_DIR = BASE_DIR / "static"

# EU member states - drives reverse-charge eligibility and EU/non-EU reporting.
EU_COUNTRIES = {
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR",
    "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK",
    "SI", "ES", "SE",
}

CURRENCY_SYMBOLS = {"CZK": "Kč", "EUR": "€", "USD": "$", "GBP": "£", "PLN": "zł", "CHF": "CHF"}
