"""Invoice number and variable-symbol generation."""
import re
from datetime import date
from typing import Optional

from sqlmodel import Session, select

from ..models import CompanyProfile, Invoice

_TOKEN = re.compile(r"\{(YYYY|YY|MM|N+)\}")


def render_pattern(pattern: str, when: date, sequence: int) -> str:
    def sub(match: re.Match) -> str:
        token = match.group(1)
        if token == "YYYY":
            return f"{when.year:04d}"
        if token == "YY":
            return f"{when.year % 100:02d}"
        if token == "MM":
            return f"{when.month:02d}"
        return str(sequence).zfill(len(token))

    return _TOKEN.sub(sub, pattern)


def _pattern_to_regex(pattern: str, when: date) -> re.Pattern:
    """Build a matcher for 'numbers belonging to this year' so the counter resets annually."""
    parts, last = [], 0
    for match in _TOKEN.finditer(pattern):
        parts.append(re.escape(pattern[last:match.start()]))
        token = match.group(1)
        if token == "YYYY":
            parts.append(re.escape(f"{when.year:04d}"))
        elif token == "YY":
            parts.append(re.escape(f"{when.year % 100:02d}"))
        elif token == "MM":
            parts.append(r"\d{2}")
        else:
            parts.append(r"(?P<seq>\d+)")
        last = match.end()
    parts.append(re.escape(pattern[last:]))
    return re.compile("^" + "".join(parts) + "$")


def next_sequence(session: Session, when: date, pattern: str) -> int:
    matcher = _pattern_to_regex(pattern, when)
    highest = 0
    for number in session.exec(select(Invoice.number)).all():
        match = matcher.match(number or "")
        if match and match.groupdict().get("seq"):
            highest = max(highest, int(match.group("seq")))
    return highest + 1


def next_invoice_number(session: Session, when: Optional[date] = None) -> dict:
    when = when or date.today()
    profile = session.get(CompanyProfile, 1) or CompanyProfile()
    sequence = next_sequence(session, when, profile.number_pattern)
    return {
        "number": render_pattern(profile.number_pattern, when, sequence),
        "variable_symbol": re.sub(
            r"\D", "", render_pattern(profile.variable_symbol_pattern, when, sequence)
        ),
        "sequence": sequence,
    }
