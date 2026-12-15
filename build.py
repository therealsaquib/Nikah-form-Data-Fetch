"""
Build script for static + serverless deployment (Vercel & Netlify).
Generates the ./dist directory from templates/, static/, config.json, and data_cache.json
using only Python's standard library.
"""

import json
import os
import re
import shutil

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.join(BASE_DIR, "dist")
DATA_DIR = os.path.join(DIST_DIR, "data")

DEFAULT_CONFIG = {
    "sheet_url": "",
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

DEFAULT_CACHE = {
    "headers": [],
    "rows": [],
    "last_fetched": None,
    "source_url": "",
}


def read_text(rel_path):
    with open(os.path.join(BASE_DIR, rel_path), "r", encoding="utf-8") as f:
        return f.read()


def write_text(path, content):
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def build_index_html():
    html = read_text(os.path.join("templates", "index.html"))
    html = html.replace("{{ url_for('static', filename='style.css') }}", "./style.css")
    html = html.replace(
        '<script src="{{ url_for(\'static\', filename=\'app.js\') }}"></script>',
        '<script src="./proposal_engine.js"></script>\n  <script src="./static_backend.js"></script>\n  <script src="./app.js"></script>',
    )
    write_text(os.path.join(DIST_DIR, "index.html"), html)


def build_print_html():
    tpl = read_text(os.path.join("templates", "print.html"))
    aside_match = re.search(
        r'(<aside id="print-options-panel".*?</aside>)', tpl, flags=re.DOTALL
    )
    if not aside_match:
        raise RuntimeError("Could not locate #print-options-panel in templates/print.html")
    options_aside = aside_match.group(1)

    static_print = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Marriage Proposal Form - Print</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body class="print-page-body">
  <div class="print-toolbar no-print">
    <div class="print-toolbar-group">
      <a href="./index.html" class="btn btn-outline btn-sm">&larr; Back to Records</a>
      <strong id="print-toolbar-title">Marriage Proposal Print Preview (A4)</strong>
      <span id="fit-status-pill" class="fit-status-pill">Checking fit...</span>
    </div>
    <div class="print-toolbar-group">
      <button id="btn-toggle-options" class="btn btn-outline btn-sm" type="button">
        &#9881; Options
      </button>
      <button id="btn-print-now" class="btn btn-primary" type="button" onclick="window.print()">
        &#128424; Print Proposal
      </button>
    </div>
  </div>

  <div id="print-error-box" class="container hidden" style="margin-top: 24px;">
    <div id="print-error-msg" class="alert alert-error"></div>
    <p style="margin-top: 12px;">
      <a href="./index.html" class="btn btn-outline">Return to Records</a>
    </p>
  </div>

  <div id="a4-height-probe" class="a4-height-probe no-print" aria-hidden="true"></div>

  <div id="print-workspace" class="print-workspace hidden">
    {options_aside}
    <div id="print-sheet-wrapper" class="print-sheet-wrapper"></div>
  </div>

  <script src="./proposal_engine.js"></script>
  <script src="./static_backend.js"></script>
  <script src="./print.js"></script>
  <script>
    (async function () {{
      const view = await window.StaticBackend.buildPrintViewData();
      if (view.error) {{
        document.getElementById("print-error-msg").textContent = view.error;
        document.getElementById("print-error-box").classList.remove("hidden");
        return;
      }}

      const titleEl = document.getElementById("print-toolbar-title");
      const btnPrint = document.getElementById("btn-print-now");
      if (view.isBatch) {{
        titleEl.textContent = `Batch Print Preview (${{view.profiles.length}} Proposals, A4)`;
        btnPrint.innerHTML = `&#128424; Print All (${{view.profiles.length}})`;
      }}

      const wrapper = document.getElementById("print-sheet-wrapper");
      wrapper.innerHTML = view.profiles
        .map((p, idx) =>
          window.StaticBackend.renderProfileCardHtml(
            p,
            view.config,
            view.printedDate,
            idx === view.profiles.length - 1
          )
        )
        .join("");

      document.getElementById("print-workspace").classList.remove("hidden");
      window.initProposalPrintPage({{
        initialDefaults: view.config.print_defaults,
        profilesData: view.profiles,
        onSaveDefaults: (payload) => window.StaticBackend.savePrintOptions(payload),
      }});
    }})();
  </script>
</body>
</html>
"""
    write_text(os.path.join(DIST_DIR, "print.html"), static_print)


def copy_seed_json(filename, fallback):
    src = os.path.join(BASE_DIR, filename)
    dst = os.path.join(DATA_DIR, filename)
    if os.path.exists(src):
        try:
            with open(src, "r", encoding="utf-8") as f:
                data = json.load(f)
            write_text(dst, json.dumps(data, indent=2, ensure_ascii=False))
            return
        except (OSError, json.JSONDecodeError):
            pass
    write_text(dst, json.dumps(fallback, indent=2, ensure_ascii=False))


def main():
    if os.path.exists(DIST_DIR):
        shutil.rmtree(DIST_DIR)
    os.makedirs(DATA_DIR, exist_ok=True)

    for asset in ("style.css", "app.js", "print.js", "proposal_engine.js", "static_backend.js"):
        shutil.copy2(os.path.join(BASE_DIR, "static", asset), os.path.join(DIST_DIR, asset))

    build_index_html()
    build_print_html()
    copy_seed_json("config.json", DEFAULT_CONFIG)
    copy_seed_json("data_cache.json", DEFAULT_CACHE)

    print(f"Built static + serverless bundle in {DIST_DIR}")


if __name__ == "__main__":
    main()
