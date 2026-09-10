#!/usr/bin/env bash
# Refuse to publish if anything private is about to be committed.
#
#   ./scripts/check-no-private-data.sh
#
# Scans the working tree, the index and the whole history. Exit 0 = clean.
#
# This script deliberately contains NO personal identifiers: a checker that
# hardcodes the names and account numbers it looks for would publish them the
# moment the repo goes public. Structural patterns are built in; your own
# specifics go in an untracked file:
#
#   cp .private-patterns.example .private-patterns
#   # then add your name, IČO, bank account and client names, one regex per line
#
# .private-patterns is git-ignored and never leaves your machine.
set -uo pipefail
cd "$(dirname "$0")/.."

FAIL=0
note() { printf '  \033[31m✗\033[0m %s\n' "$1"; FAIL=1; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }

# Files reviewed and known to hold only invented data.
ALLOWLIST='scripts/check-no-private-data\.sh|backend/app/scripts/seed_demo\.py|\.private-patterns\.example'

echo "── 1. data files that must never be tracked ──"
TRACKED=$(git ls-files 2>/dev/null | grep -E '^(data/|import-samples/)|\.(db|sqlite3?|pdf)$' || true)
if [ -n "$TRACKED" ]; then
  note "git is tracking data files:"; echo "$TRACKED" | sed 's/^/      /'
else
  ok "no database, PDF or data/ file is tracked"
fi

echo "── 2. bank details in tracked source ──"
FILES=$(git ls-files 2>/dev/null || find . -type f -not -path './.git/*')
# Lockfiles are generated and full of base64 hashes that look like IBANs.
FILES=$(echo "$FILES" | grep -vE "^($ALLOWLIST)$" | grep -vE '(package-lock\.json|yarn\.lock|poetry\.lock)$' || true)

# Documented placeholders that are supposed to be here. Anything bank-shaped
# that is NOT one of these gets reported.
BENIGN='123456-1234567890/0800|123457-1234567890/0800|CZ0508001234561234567890|CZ2408001234571234567890|DEMOCZPPXXX'

# Precise shapes: a real IBAN starts with an ISO country code + 2 check digits;
# a BIC is bank(4) + country(2) + location(2) + optional branch(3).
EU='CZ|SK|AT|DE|PL|NL|BE|FR|IT|ES|PT|IE|SE|DK|FI|HU|RO|BG|HR|SI|EE|LV|LT|LU|GR|CY|MT|CH|GB|NO'
BANKISH="\\b(($EU)[0-9]{2}[0-9A-Z]{11,28})\\b|\\b([A-Z]{4}($EU)[A-Z0-9]{2}(XXX)?)\\b|\\b([0-9]{1,6}-[0-9]{2,10}/[0-9]{4})\\b"

FOUND=$(echo "$FILES" | tr '\n' '\0' \
        | xargs -0 grep -rhoIE "$BANKISH" 2>/dev/null \
        | sort -u | grep -vE "^($BENIGN)$" || true)
if [ -n "$FOUND" ]; then
  note "unexpected bank-detail-shaped strings:"
  echo "$FOUND" | sed 's/^/      /'
  echo "$FILES" | tr '\n' '\0' | xargs -0 grep -rlIE "$BANKISH" 2>/dev/null \
    | sed 's/^/        in: /' | head -10
else
  ok "no IBAN, BIC or account number beyond the documented placeholders"
fi

echo "── 3. your own patterns (.private-patterns) ──"
if [ -f .private-patterns ]; then
  PRIV_HITS=0; N=0
  while IFS= read -r pat; do
    [ -z "$pat" ] && continue
    case "$pat" in \#*) continue ;; esac
    N=$((N+1))
    found=$(echo "$FILES" | tr '\n' '\0' | xargs -0 grep -rlIF "$pat" 2>/dev/null || true)
    if [ -n "$found" ]; then
      note "private string found in:"; echo "$found" | sed 's/^/      /'
      PRIV_HITS=1
    fi
  done < .private-patterns
  [ "$PRIV_HITS" -eq 0 ] && ok "none of your $N private strings appear in tracked source"
else
  printf '  \033[33m!\033[0m no .private-patterns file — copy .private-patterns.example to enable this check\n'
fi

echo "── 4. git history ──"
if [ -d .git ]; then
  COMMITS=$(git rev-list --all --count 2>/dev/null || echo 0)
  BAD=$(git log --all --diff-filter=A --name-only --pretty=format: 2>/dev/null \
        | grep -E '^(data/|import-samples/)|\.(db|sqlite3?|pdf)$' | sort -u || true)
  if [ -n "$BAD" ]; then
    note "data files exist in history — rewriting is unreliable, start a fresh repo:"
    echo "$BAD" | sed 's/^/      /'
  else
    ok "history clean across $COMMITS commit(s)"
  fi
  R=$(git remote -v | awk '{print $2}' | sort -u | tr '\n' ' ')
  [ -n "$R" ] && echo "  ℹ remote(s): $R"
fi

echo
[ "$FAIL" -eq 0 ] && printf '\033[32mCLEAN — safe to push.\033[0m\n' \
                  || printf '\033[31mBLOCKED — fix the above before pushing.\033[0m\n'
exit $FAIL
