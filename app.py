"""
Marriage Proposal Form Printer - Flask Backend
A minimal local web app that fetches Google Form responses from a public
Google Sheet (CSV export), caches them locally for offline use, and renders
print-ready A4 Marriage Proposal Form (rishta biodata) pages.
"""

import csv
import io
import json
import os
import re
from datetime import datetime
from urllib.parse import parse_qs, urlparse

import requests
from flask import Flask, jsonify, render_template, request

import tempfile

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
CACHE_PATH = os.path.join(BASE_DIR, "data_cache.json")
TMP_CONFIG_PATH = os.path.join(tempfile.gettempdir(), "proposal_printer_config.json")
TMP_CACHE_PATH = os.path.join(tempfile.gettempdir(), "proposal_printer_cache.json")

DEFAULT_SHEET_URL = (
    "https://docs.google.com/spreadsheets/d/"
    "1XQxEAliK8WlN_MswitiilCKC1KAIam-koumJCwhGkUU/edit?usp=sharing"
)

DEFAULT_CONFIG = {
    "sheet_url": DEFAULT_SHEET_URL,
    "header_text": "Bismillah ir-Rahman ir-Rahim",
    "org_name": "",
    "logo_data": "",
    "photo_column": "auto",
    "photo_column_2": "auto",
    "gender_column": "auto",
    "male_labels": "",
    "female_labels": "",
    "print_defaults": {
        "print_photo": True,
        "hide_contact": False,
        "hide_income": False,
        "excluded_sections": [],
        "excluded_fields": [],
    },
}

app = Flask(__name__)
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0


@app.after_request
def add_no_cache_headers(response):
    """Prevent stale browser caching of local dashboard/print pages and JS."""
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


# ---------------------------------------------------------------------------
# Local JSON Storage Helpers (config.json & data_cache.json)
# ---------------------------------------------------------------------------

def _read_json_with_fallback(primary_path, fallback_path):
    has_primary = os.path.exists(primary_path)
    has_fallback = os.path.exists(fallback_path)
    if has_primary and has_fallback:
        order = (
            (fallback_path, primary_path)
            if os.path.getmtime(fallback_path) >= os.path.getmtime(primary_path)
            else (primary_path, fallback_path)
        )
    else:
        order = (primary_path, fallback_path)
    for path in order:
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except (OSError, json.JSONDecodeError):
                continue
    return None


def _write_json_with_fallback(primary_path, fallback_path, payload):
    try:
        with open(primary_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
    except OSError:
        with open(fallback_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)


def load_config():
    """Load settings from config.json, creating it with defaults if missing."""
    data = _read_json_with_fallback(CONFIG_PATH, TMP_CONFIG_PATH)
    if data is None:
        try:
            save_config(DEFAULT_CONFIG)
        except OSError:
            pass
        return json.loads(json.dumps(DEFAULT_CONFIG))
    merged = json.loads(json.dumps(DEFAULT_CONFIG))
    for k, v in data.items():
        if k == "print_defaults" and isinstance(v, dict):
            merged["print_defaults"].update(v)
        else:
            merged[k] = v
    return merged


def save_config(config):
    """Persist settings to config.json (falling back to temp dir if read-only)."""
    _write_json_with_fallback(CONFIG_PATH, TMP_CONFIG_PATH, config)


def load_cache():
    """Load the last fetched sheet data from data_cache.json, trimming messy cells."""
    data = _read_json_with_fallback(CACHE_PATH, TMP_CACHE_PATH)
    if not isinstance(data, dict):
        return {
            "headers": [],
            "rows": [],
            "last_fetched": None,
            "source_url": "",
        }
    headers = [str(h).strip() for h in data.get("headers", [])]
    cleaned_rows = []
    for row in data.get("rows", []):
        if not isinstance(row, dict):
            continue
        cleaned = {str(k).strip(): (str(v).strip() if v is not None else "") for k, v in row.items()}
        if any(cleaned.get(h, "") for h in headers):
            cleaned_rows.append(cleaned)
    return {
        "headers": headers,
        "rows": cleaned_rows,
        "last_fetched": data.get("last_fetched"),
        "source_url": data.get("source_url", ""),
    }


def save_cache(cache_data):
    """Save fetched headers and rows to data_cache.json (falling back to temp dir if read-only)."""
    _write_json_with_fallback(CACHE_PATH, TMP_CACHE_PATH, cache_data)


# ---------------------------------------------------------------------------
# Google Sheet URL Conversion & CSV Fetching
# ---------------------------------------------------------------------------

def build_csv_export_url(sheet_url):
    """
    Convert a Google Sheet share link or 'Publish to web' link into a direct
    CSV export URL.

    Supported formats:
      1. Standard share/edit URL:
         https://docs.google.com/spreadsheets/d/<ID>/edit?usp=sharing
         https://docs.google.com/spreadsheets/d/<ID>/edit#gid=123
      2. Publish-to-web URL:
         https://docs.google.com/spreadsheets/d/e/<PUB_ID>/pubhtml
         https://docs.google.com/spreadsheets/d/e/<PUB_ID>/pub?output=csv
      3. Direct CSV export URL (returned as-is)
    """
    if not sheet_url or not isinstance(sheet_url, str):
        raise ValueError("Please enter a Google Sheet link in Settings.")

    url = sheet_url.strip()
    parsed = urlparse(url)

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Invalid URL. Please paste a full https:// Google Sheet link.")

    # Allow direct CSV URLs (also useful for local testing with a sample CSV server)
    if "format=csv" in parsed.query or "output=csv" in parsed.query or parsed.path.endswith(".csv"):
        return url

    if "docs.google.com" not in parsed.netloc or "/spreadsheets/" not in parsed.path:
        raise ValueError(
            "Link does not look like a Google Sheet URL. "
            "It should start with https://docs.google.com/spreadsheets/d/..."
        )

    # Extract gid from query string or URL fragment (#gid=12345)
    query_params = parse_qs(parsed.query)
    gid = query_params.get("gid", [None])[0]
    if not gid and parsed.fragment:
        frag_match = re.search(r"gid=(\d+)", parsed.fragment)
        if frag_match:
            gid = frag_match.group(1)

    # Case 1: Publish-to-web URL (/spreadsheets/d/e/<PUB_ID>/...)
    pub_match = re.search(r"/spreadsheets/d/e/([a-zA-Z0-9_-]+)", parsed.path)
    if pub_match:
        pub_id = pub_match.group(1)
        export_url = f"https://docs.google.com/spreadsheets/d/e/{pub_id}/pub?output=csv"
        if gid:
            export_url += f"&gid={gid}&single=true"
        return export_url

    # Case 2: Standard Google Sheet URL (/spreadsheets/d/<ID>/...)
    sheet_match = re.search(r"/spreadsheets/d/([a-zA-Z0-9_-]+)", parsed.path)
    if sheet_match:
        sheet_id = sheet_match.group(1)
        export_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv"
        if gid:
            export_url += f"&gid={gid}"
        return export_url

    raise ValueError(
        "Could not find a Google Sheet ID in that link. "
        "Please copy the full URL from your browser address bar or Share dialog."
    )


def fetch_sheet_csv(sheet_url):
    """
    Fetch and parse CSV rows from the configured Google Sheet link.
    Raises ValueError with user-friendly messages on network, permission, or parse errors.
    """
    csv_url = build_csv_export_url(sheet_url)

    try:
        resp = requests.get(
            csv_url,
            timeout=15,
            headers={"User-Agent": "NikahRecordsPrinter/1.0"},
            allow_redirects=True,
        )
    except requests.exceptions.Timeout:
        raise ValueError(
            "Request timed out while contacting Google Sheets. "
            "Check your internet connection and try again."
        )
    except requests.exceptions.ConnectionError:
        raise ValueError(
            "Could not connect to Google Sheets (offline or DNS error). "
            "You can still view and print previously cached records."
        )
    except requests.exceptions.RequestException as exc:
        raise ValueError(f"Network error while fetching sheet: {exc}")

    if resp.status_code in (401, 403):
        raise ValueError(
            "Access denied by Google Sheets. "
            "Set the sheet to 'Anyone with the link can view' in Share settings."
        )
    if resp.status_code == 404:
        raise ValueError(
            "Google Sheet not found (404). Please verify the sheet link in Settings."
        )
    if resp.status_code >= 400:
        raise ValueError(f"Google Sheets returned HTTP {resp.status_code}.")

    # Google redirects private sheets to an HTML login page with HTTP 200
    content_type = resp.headers.get("Content-Type", "").lower()
    text_sample = resp.text.lstrip()[:200].lower()
    if "text/html" in content_type or text_sample.startswith("<!doctype") or text_sample.startswith("<html"):
        raise ValueError(
            "This sheet is private or requires Google login. "
            "Set the sheet to 'Anyone with the link can view' (or use Publish to web)."
        )

    # Decode cleanly as UTF-8 (handling BOM if present)
    resp.encoding = "utf-8-sig"
    csv_text = resp.text

    reader = csv.reader(io.StringIO(csv_text))
    all_rows = list(reader)

    if not all_rows:
        raise ValueError("The Google Sheet is empty (no rows found).")

    raw_headers = all_rows[0]
    # Keep header names exact, ensure uniqueness if duplicate column names exist
    headers = []
    seen_counts = {}
    for idx, h in enumerate(raw_headers):
        name = h.strip() if h.strip() else f"Column {idx + 1}"
        if name in seen_counts:
            seen_counts[name] += 1
            name = f"{name} ({seen_counts[name]})"
        else:
            seen_counts[name] = 1
        headers.append(name)

    if not headers:
        raise ValueError("No column headers were found in the first row of the sheet.")

    records = []
    for row in all_rows[1:]:
        # Skip completely blank rows
        if not any(cell.strip() for cell in row):
            continue
        record = {}
        for i, header in enumerate(headers):
            record[header] = row[i].strip() if i < len(row) else ""
        records.append(record)

    return headers, records


# ---------------------------------------------------------------------------
# Google Drive Photo Detection & Helpers
# ---------------------------------------------------------------------------

DRIVE_ID_PATTERNS = [
    re.compile(r"drive\.google\.com/file/d/([a-zA-Z0-9_-]{10,})"),
    re.compile(r"drive\.google\.com/open\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})"),
    re.compile(r"drive\.google\.com/uc\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})"),
    re.compile(r"drive\.google\.com/thumbnail\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})"),
    re.compile(r"lh3\.googleusercontent\.com/d/([a-zA-Z0-9_-]{10,})"),
]


def extract_drive_file_id(value):
    """Extract a Google Drive file ID from a cell value, or return None."""
    if not value or not isinstance(value, str):
        return None
    for pattern in DRIVE_ID_PATTERNS:
        match = pattern.search(value)
        if match:
            return match.group(1)
    return None


def drive_thumbnail_url(file_id):
    """Build the Google Drive thumbnail URL used to display uploaded photos."""
    if not file_id:
        return ""
    return f"https://drive.google.com/thumbnail?id={file_id}&sz=w600"


def detect_photo_columns(headers, rows, config):
    """
    Determine up to 2 photo columns from settings or by scanning rows for
    Google Drive links.
    Returns a list of dicts: [{"column": col_name, "label": display_label}, ...]
    """
    auto_detected = []
    for col in headers:
        # Check if any row has a Drive file ID in this column
        if any(extract_drive_file_id(row.get(col, "")) for row in rows):
            auto_detected.append(col)
        # Fallback: also recognize headers mentioning photo if no Drive link yet
    if not auto_detected:
        for col in headers:
            low = col.lower()
            if "photo" in low or "picture" in low or "image" in low:
                auto_detected.append(col)

    col1_setting = config.get("photo_column", "auto")
    col2_setting = config.get("photo_column_2", "auto")

    chosen = []

    # Primary photo column
    if col1_setting == "none":
        pass
    elif col1_setting == "auto":
        if auto_detected:
            chosen.append(auto_detected[0])
    elif col1_setting in headers:
        chosen.append(col1_setting)

    # Secondary photo column (for Bride/Groom dual photo support)
    if col2_setting == "none":
        pass
    elif col2_setting == "auto":
        for candidate in auto_detected:
            if candidate not in chosen:
                chosen.append(candidate)
                break
    elif col2_setting in headers and col2_setting not in chosen:
        chosen.append(col2_setting)

    # Assign clear labels (Groom / Bride if 2 columns exist)
    if len(chosen) == 1:
        return [{"column": chosen[0], "label": "Photo"}]

    if len(chosen) >= 2:
        c1, c2 = chosen[0], chosen[1]
        l1, l2 = c1.lower(), c2.lower()
        # Match Groom / Bride keywords if present in headers
        if "bride" in l1 and "groom" in l2:
            return [
                {"column": c2, "label": "Groom Photo"},
                {"column": c1, "label": "Bride Photo"},
            ]
        label1 = "Groom Photo" if "groom" in l1 or "bride" not in l1 else "Bride Photo"
        label2 = "Bride Photo" if label1 == "Groom Photo" else "Groom Photo"
        return [
            {"column": c1, "label": label1},
            {"column": c2, "label": label2},
        ]

    return []


# ---------------------------------------------------------------------------
# Gender Detection, Field Grouping & Filter Metadata
# ---------------------------------------------------------------------------

SECTION_ORDER = [
    "Personal Details",
    "Education & Occupation",
    "Family Details",
    "Religious/Sect Details",
    "Contact Details",
    "Partner Preferences",
    "Additional Details",
]

PREF_EXCLUSION_TOKENS = (
    "prefer",
    "expectation",
    "partner",
    "looking for",
    "desired",
    "match preference",
    "requirement",
    "مطلوبہ",
    "ترجیح",
)

FAMILY_EXCLUSION_TOKENS = (
    "father",
    "mother",
    "brother",
    "sister",
    "parent",
    "guardian",
    "wali",
    "والد",
    "والدہ",
    "بھائی",
    "بہن",
    "سرپرست",
)


def strip_duplicate_suffix(header):
    """Remove trailing duplicate-header suffix like ' (2)' for clean display."""
    return re.sub(r"\s*\(\d+\)$", "", header or "").strip()


def _has_any(text, tokens):
    return any(tok in text for tok in tokens)


def classify_column_gender(headers):
    """
    Tag each column as 'male', 'female', or 'shared'.
    Uses explicit header markers (excluding partner-preference columns) and
    propagates section gender across duplicate-header sibling groups (e.g. 'Age (Years)' vs 'Age (Years) (2)').
    """
    base_counts = {}
    for h in headers:
        base = strip_duplicate_suffix(h).lower()
        base_counts[base] = base_counts.get(base, 0) + 1

    col_genders = {}
    for h in headers:
        low = h.lower()
        if _has_any(low, PREF_EXCLUSION_TOKENS) or _has_any(low, FAMILY_EXCLUSION_TOKENS):
            col_genders[h] = "shared"
            continue

        is_female = bool(
            re.search(r"\b(bride|girl|female|woman|dulhan)\b", low)
            or "bride-to-be" in low
            or "لڑکی" in low
            or "دولہن" in low
        )
        is_male = bool(
            re.search(r"\b(groom|boy|male|man|dulha)\b", low)
            or "groom-to-be" in low
            or "لڑکا" in low
            or "لڑکے" in low
            or "دولہا" in low
        )
        if is_female and not is_male:
            col_genders[h] = "female"
        elif is_male and not is_female:
            col_genders[h] = "male"
        else:
            col_genders[h] = "shared"

    # Propagate section anchor gender to duplicate-sibling columns that sit in a
    # gender-specific block (like Bride's DOB/Age/City vs Groom's DOB (2)/Age (2)/City (2))
    active_gender = None
    for h in headers:
        explicit = col_genders[h]
        if explicit in ("male", "female"):
            active_gender = explicit
            continue
        base = strip_duplicate_suffix(h).lower()
        if active_gender and base_counts.get(base, 0) > 1:
            col_genders[h] = active_gender
        elif _has_any(h.lower(), ("mobile", "phone", "whatsapp", "email", "father", "religious", "maslak", "profession")):
            # Reached shared candidate/family section
            active_gender = None

    return col_genders


def parse_gender_value(val, config=None):
    """Normalize a cell value to 'Male', 'Female', or None using Settings labels first."""
    raw = (val or "").strip()
    if not raw:
        return None
    low = raw.lower()
    config = config or {}

    def match_custom(label_str):
        labels = [lbl.strip().lower() for lbl in (label_str or "").split(",") if lbl.strip()]
        for lbl in labels:
            if low == lbl:
                return True
        for lbl in sorted(labels, key=len, reverse=True):
            if len(lbl) >= 2 and lbl in low:
                return True
        return False

    male_custom = match_custom(config.get("male_labels", ""))
    female_custom = match_custom(config.get("female_labels", ""))
    if female_custom and not male_custom:
        return "Female"
    if male_custom and not female_custom:
        return "Male"

    # Built-in multilingual detection (check female terms before male word-boundary terms)
    is_female = bool(
        low in ("f", "female", "bride", "girl", "woman")
        or re.search(r"\b(female|bride|girl|woman|ladki|dulhan)\b", low)
        or "لڑکی" in raw
        or "عورت" in raw
        or "دولہن" in raw
        or "خاتون" in raw
    )
    is_male = bool(
        low in ("m", "male", "groom", "boy", "man")
        or re.search(r"\b(male|groom|boy|man|ladka|dulha)\b", low)
        or "لڑکا" in raw
        or "لڑکے" in raw
        or "مرد" in raw
        or "دولہا" in raw
    )
    if is_female and not is_male:
        return "Female"
    if is_male and not is_female:
        return "Male"
    return None


def detect_gender_column(headers, rows, config):
    """Locate the gender/form-type column from Settings or header/value heuristics."""
    setting = (config or {}).get("gender_column", "auto")
    if setting == "none":
        return None
    if setting and setting != "auto":
        return setting if setting in headers else None

    gender_header_tokens = (
        "gender",
        "sex",
        "profile for",
        "applicant type",
        "form type",
        "select form type",
        "proposal for",
        "boy/girl",
        "male/female",
        "bride/groom",
        "جنس",
        "فارم کی قسم",
        "ابتدائی سوال",
    )
    for h in headers:
        low = h.lower()
        if _has_any(low, PREF_EXCLUSION_TOKENS):
            continue
        if any(tok in low for tok in gender_header_tokens):
            return h

    # Fallback: scan short-answer columns (<= 6 distinct values) where at least
    # 80% of non-empty values clearly map to Male/Female (excluding preferences/names)
    non_gender_tokens = PREF_EXCLUSION_TOKENS + FAMILY_EXCLUSION_TOKENS + (
        "name",
        "note",
        "detail",
        "remark",
        "about",
        "bio",
        "address",
        "email",
        "phone",
        "mobile",
        "occupation",
        "education",
        "city",
    )
    for h in headers:
        low = h.lower()
        if _has_any(low, non_gender_tokens):
            continue
        raw_vals = [str(r.get(h, "")).strip() for r in rows if str(r.get(h, "")).strip()]
        if not raw_vals:
            continue
        distinct_vals = set(raw_vals)
        if 1 <= len(distinct_vals) <= 6:
            parsed_all = [parse_gender_value(v, config) for v in raw_vals]
            hits = [p for p in parsed_all if p in ("Male", "Female")]
            if hits and (len(hits) / len(raw_vals)) >= 0.8:
                return h
    return None


def detect_record_gender(row, headers, gender_col, col_genders, config):
    """Return 'Male', 'Female', or 'Unknown' for a single row."""
    if gender_col:
        parsed = parse_gender_value(row.get(gender_col, ""), config)
        if parsed in ("Male", "Female"):
            return parsed

    male_hits = 0
    female_hits = 0
    for h in headers:
        val = str(row.get(h, "")).strip()
        if not val:
            continue
        cg = col_genders.get(h, "shared")
        if cg == "male":
            male_hits += 1
        elif cg == "female":
            female_hits += 1

    if male_hits > female_hits:
        return "Male"
    if female_hits > male_hits:
        return "Female"
    return "Unknown"


def detect_filter_columns(headers):
    """Map logical filter keys to matching sheet column lists for cross-gender filtering."""
    groups = {
        "age": [],
        "city": [],
        "education": [],
        "occupation": [],
        "marital_status": [],
        "sect": [],
    }
    for h in headers:
        low = h.lower()
        if _has_any(low, PREF_EXCLUSION_TOKENS) or _has_any(low, FAMILY_EXCLUSION_TOKENS):
            continue
        if (re.search(r"\bage\b", low) or "عمر" in h) and "dob" not in low and "birth" not in low:
            groups["age"].append(h)
        elif any(k in low for k in ("city", "location", "area", "town", "village", "residence", "شہر", "علاقہ")) and "workplace" not in low and "رہائش" not in h:
            groups["city"].append(h)
        elif any(k in low for k in ("educat", "qualif", "degree", "تعلیم", "سند")):
            groups["education"].append(h)
        elif any(k in low for k in ("occupat", "profess", "employ", "job", "business", "career", "پیشہ", "ملازمت", "کاروبار")) and "workplace" not in low:
            groups["occupation"].append(h)
        elif any(k in low for k in ("marital", "marriage status", "ازدواجی")):
            groups["marital_status"].append(h)
        elif any(k in low for k in ("sect", "maslak", "fiqh", "denomination", "مسلک")):
            groups["sect"].append(h)
    return groups


def classify_field_section(header):
    """Assign a field header to one of the proposal sections."""
    low = header.lower()

    if _has_any(low, PREF_EXCLUSION_TOKENS) or any(k in low for k in ("special condition", "شرط")):
        return "Partner Preferences"

    if any(
        k in low
        for k in (
            "mobile",
            "phone",
            "contact",
            "whatsapp",
            "email",
            "e-mail",
            "address",
            "telephone",
            "موبائل",
            "واٹس ایپ",
            "نمبر",
            "فون",
            "پتہ",
            "رابطہ",
        )
    ):
        return "Contact Details"

    if _has_any(low, FAMILY_EXCLUSION_TOKENS) or any(
        k in low for k in ("family", "sibling", "residence", "house", "home", "native", "caste", "biradari", "خاندان", "رہائش", "مکان")
    ):
        return "Family Details"

    if any(
        k in low
        for k in (
            "religi",
            "sect",
            "maslak",
            "fiqh",
            "islamic",
            "prayer",
            "namaz",
            "hijab",
            "beard",
            "deeni",
            "dini",
            "quran",
            "hafiz",
            "aalim",
            "madrasa",
            "دینی",
            "مسلک",
            "مذہب",
            "نماز",
            "حافظ",
            "عالم",
        )
    ):
        return "Religious/Sect Details"

    if any(
        k in low
        for k in (
            "educat",
            "qualif",
            "degree",
            "school",
            "college",
            "university",
            "diploma",
            "occupat",
            "profess",
            "employ",
            "job",
            "work",
            "business",
            "company",
            "office",
            "income",
            "salary",
            "earning",
            "designation",
            "career",
            "عصری تعلیم",
            "سند",
            "پیشہ",
            "ملازمت",
            "کاروبار",
            "آمدنی",
            "ادارے",
        )
    ):
        return "Education & Occupation"

    if any(
        k in low
        for k in (
            "name",
            "dob",
            "birth",
            "age",
            "height",
            "weight",
            "complexion",
            "skin",
            "marital",
            "status",
            "city",
            "area",
            "location",
            "town",
            "village",
            "country",
            "nationality",
            "language",
            "tongue",
            "hobby",
            "hobbies",
            "about",
            "bio",
            "health",
            "disability",
            "blood",
            "other relevant",
            "نام",
            "پیدائش",
            "عمر",
            "قد",
            "ازدواجی",
            "شہر",
            "علاقہ",
            "زبان",
            "دیگر اہم معلومات",
        )
    ):
        return "Personal Details"

    return "Additional Details"


def is_contact_field(header):
    low = header.lower()
    return any(
        k in low
        for k in (
            "mobile",
            "phone",
            "whatsapp",
            "email",
            "e-mail",
            "address",
            "contact",
            "telephone",
            "موبائل",
            "واٹس ایپ",
            "نمبر",
            "فون",
            "پتہ",
            "رابطہ",
        )
    )


def is_income_field(header):
    low = header.lower()
    return any(k in low for k in ("income", "salary", "earning", "ctc", "package", "pay", "آمدنی", "تنخواہ"))


def is_long_field(header, value):
    low = header.lower()
    if len(value) >= 75 or "\n" in value:
        return True
    return any(
        k in low
        for k in (
            "about",
            "bio",
            "introduction",
            "expectation",
            "preference",
            "condition",
            "important note",
            "other relevant",
            "workplace",
            "confirmation",
            "agreement",
            "consent",
            "involvement",
            "تعارف",
            "تفصیل",
            "وضاحت",
            "ترجیح",
        )
    )


def pick_single_proposal_photo(photos, gender):
    """Select the single most relevant passport photo slot for a proposal."""
    if not photos:
        return {"column": "", "label": "Photo", "raw_url": "", "file_id": "", "thumbnail_url": ""}
    if len(photos) == 1:
        return photos[0]

    # Prefer whichever photo slot actually has a Drive URL/value
    for p in photos:
        if p.get("thumbnail_url") or p.get("raw_url"):
            return p

    target = "groom" if gender == "Male" else ("bride" if gender == "Female" else "")
    if target:
        for p in photos:
            if target in (p.get("label", "") + " " + p.get("column", "")).lower():
                return p
    return photos[0]


def build_proposal_profile(row_id, row, headers, photo_columns, gender_col, col_genders, config):
    """Build normalized, gender-filtered, section-grouped proposal data for printing."""
    gender = detect_record_gender(row, headers, gender_col, col_genders, config)
    subtitle = (
        "Groom Profile"
        if gender == "Male"
        else ("Bride Profile" if gender == "Female" else "Candidate Profile")
    )

    photos = enrich_row_photos(row, photo_columns)
    photo = pick_single_proposal_photo(photos, gender)
    photo_col_names = {p["column"] for p in photo_columns}

    grouped = {sec: [] for sec in SECTION_ORDER}
    for h in headers:
        if h in photo_col_names or (gender_col and h == gender_col):
            continue
        val = str(row.get(h, "")).strip()
        if not val:
            continue
        cg = col_genders.get(h, "shared")
        if gender == "Male" and cg == "female":
            continue
        if gender == "Female" and cg == "male":
            continue

        label = strip_duplicate_suffix(h)
        section = classify_field_section(label)
        grouped[section].append(
            {
                "key": label.lower(),
                "raw_header": h,
                "label": label,
                "value": val,
                "is_contact": is_contact_field(label) or section == "Contact Details",
                "is_income": is_income_field(label),
                "is_long": is_long_field(label, val),
            }
        )

    sections = [
        {"title": sec, "key": sec.lower(), "fields": grouped[sec]}
        for sec in SECTION_ORDER
        if grouped[sec]
    ]

    return {
        "row_id": row_id,
        "gender": gender,
        "subtitle": subtitle,
        "photo": photo,
        "sections": sections,
    }


def enrich_row_photos(row, photo_columns):
    """Attach resolved Drive file IDs and thumbnail URLs for a single record."""
    photos = []
    for pcol in photo_columns:
        col_name = pcol["column"]
        raw_val = row.get(col_name, "")
        file_id = extract_drive_file_id(raw_val)
        photos.append(
            {
                "column": col_name,
                "label": pcol["label"],
                "raw_url": raw_val,
                "file_id": file_id or "",
                "thumbnail_url": drive_thumbnail_url(file_id) if file_id else "",
            }
        )
    return photos


def build_records_payload(headers, rows, config, last_fetched=None, has_cache=None):
    """Compute photo, gender, and filter metadata shared across dashboard API responses."""
    photo_columns = detect_photo_columns(headers, rows, config)
    col_genders = classify_column_gender(headers)
    gender_col = detect_gender_column(headers, rows, config)
    filter_columns = detect_filter_columns(headers)

    rows_meta = [enrich_row_photos(r, photo_columns) for r in rows]
    rows_gender = [
        detect_record_gender(r, headers, gender_col, col_genders, config) for r in rows
    ]

    payload = {
        "config": config,
        "headers": headers,
        "rows": rows,
        "rows_photos": rows_meta,
        "rows_gender": rows_gender,
        "col_genders": col_genders,
        "gender_col": gender_col or "",
        "filter_columns": filter_columns,
        "photo_columns": photo_columns,
    }
    if last_fetched is not None:
        payload["last_fetched"] = last_fetched
    if has_cache is not None:
        payload["has_cache"] = has_cache
    return payload


# ---------------------------------------------------------------------------
# Flask Routes
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    """Render the main Marriage Proposal Form Printer dashboard."""
    return render_template("index.html")


@app.route("/print/<int:row_id>")
def print_record(row_id):
    """Render the print-ready A4 Marriage Proposal Form for a single record."""
    config = load_config()
    cache = load_cache()
    headers = cache["headers"]
    rows = cache["rows"]

    if row_id < 0 or row_id >= len(rows):
        return (
            render_template(
                "print.html",
                error="Record not found. Please return to the records list and refresh.",
                config=config,
                profiles=[],
                is_batch=False,
                printed_date=datetime.now().strftime("%d %B %Y"),
            ),
            404,
        )

    photo_columns = detect_photo_columns(headers, rows, config)
    col_genders = classify_column_gender(headers)
    gender_col = detect_gender_column(headers, rows, config)
    profile = build_proposal_profile(
        row_id, rows[row_id], headers, photo_columns, gender_col, col_genders, config
    )

    return render_template(
        "print.html",
        error=None,
        config=config,
        profiles=[profile],
        is_batch=False,
        printed_date=datetime.now().strftime("%d %B %Y"),
    )


@app.route("/print/batch")
def print_batch():
    """Render multiple Marriage Proposal Forms (one per A4 page) for selected records."""
    config = load_config()
    cache = load_cache()
    headers = cache["headers"]
    rows = cache["rows"]

    ids_raw = request.args.get("ids", "")
    selected_ids = []
    for part in ids_raw.split(","):
        part = part.strip()
        if part.isdigit():
            idx = int(part)
            if 0 <= idx < len(rows) and idx not in selected_ids:
                selected_ids.append(idx)

    if not selected_ids:
        return (
            render_template(
                "print.html",
                error="No valid records were selected for batch printing.",
                config=config,
                profiles=[],
                is_batch=True,
                printed_date=datetime.now().strftime("%d %B %Y"),
            ),
            400,
        )

    photo_columns = detect_photo_columns(headers, rows, config)
    col_genders = classify_column_gender(headers)
    gender_col = detect_gender_column(headers, rows, config)
    profiles = [
        build_proposal_profile(
            idx, rows[idx], headers, photo_columns, gender_col, col_genders, config
        )
        for idx in selected_ids
    ]

    return render_template(
        "print.html",
        error=None,
        config=config,
        profiles=profiles,
        is_batch=True,
        printed_date=datetime.now().strftime("%d %B %Y"),
    )


@app.route("/api/data", methods=["GET"])
def api_get_data():
    """Return cached records, headers, gender/photo/filter metadata, and settings."""
    config = load_config()
    cache = load_cache()
    payload = build_records_payload(
        cache["headers"],
        cache["rows"],
        config,
        last_fetched=cache["last_fetched"],
        has_cache=bool(cache["headers"]),
    )
    return jsonify(payload)


@app.route("/api/refresh", methods=["POST"])
def api_refresh_data():
    """Fetch fresh data from Google Sheets, cache it locally, and return it."""
    config = load_config()
    body = request.get_json(silent=True) or {}
    raw_url = body.get("sheet_url")
    if raw_url is None:
        raw_url = config.get("sheet_url") or ""
    sheet_url = str(raw_url).strip()

    if sheet_url and sheet_url != config.get("sheet_url"):
        config["sheet_url"] = sheet_url
        save_config(config)

    try:
        headers, rows = fetch_sheet_csv(sheet_url)
    except ValueError as err:
        return jsonify({"ok": False, "error": str(err)}), 400
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Unexpected error while fetching sheet: {exc}"}), 500

    try:
        now_iso = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cache_payload = {
            "headers": headers,
            "rows": rows,
            "last_fetched": now_iso,
            "source_url": sheet_url,
        }
        save_cache(cache_payload)

        payload = build_records_payload(
            headers,
            rows,
            config,
            last_fetched=now_iso,
            has_cache=True,
        )
        payload["ok"] = True
        return jsonify(payload)
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Failed to process sheet records: {exc}"}), 500


@app.route("/api/settings", methods=["POST"])
def api_save_settings():
    """Update app, gender mapping, and proposal header settings in config.json."""
    config = load_config()
    body = request.get_json(silent=True) or {}

    for key in (
        "sheet_url",
        "header_text",
        "org_name",
        "logo_data",
        "photo_column",
        "photo_column_2",
        "gender_column",
        "male_labels",
        "female_labels",
    ):
        if key in body and isinstance(body[key], str):
            config[key] = body[key].strip() if key != "logo_data" else body[key]

    save_config(config)

    cache = load_cache()
    payload = build_records_payload(cache["headers"], cache["rows"], config)
    payload["ok"] = True
    return jsonify(payload)


@app.route("/api/print-options", methods=["POST"])
def api_save_print_options():
    """Persist default print options (toggles & excluded sections/fields) in config.json."""
    config = load_config()
    body = request.get_json(silent=True) or {}
    defaults = config.get("print_defaults", {})

    if "print_photo" in body:
        defaults["print_photo"] = bool(body["print_photo"])
    if "hide_contact" in body:
        defaults["hide_contact"] = bool(body["hide_contact"])
    if "hide_income" in body:
        defaults["hide_income"] = bool(body["hide_income"])
    if "excluded_sections" in body and isinstance(body["excluded_sections"], list):
        defaults["excluded_sections"] = [str(x).strip().lower() for x in body["excluded_sections"] if str(x).strip()]
    if "excluded_fields" in body and isinstance(body["excluded_fields"], list):
        defaults["excluded_fields"] = [str(x).strip().lower() for x in body["excluded_fields"] if str(x).strip()]

    config["print_defaults"] = defaults
    save_config(config)
    return jsonify({"ok": True, "print_defaults": defaults})


if __name__ == "__main__":
    # Ensure config.json exists on first launch
    load_config()
    print("Starting Marriage Proposal Form Printer at http://localhost:5000")
    app.run(host="127.0.0.1", port=5000, debug=False)
