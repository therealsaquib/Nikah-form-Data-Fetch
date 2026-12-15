/**
 * Marriage Proposal Form Printer - Static Deployment Adapter (Vercel / Netlify)
 * Uses localStorage for settings/cache persistence (seeded from ./data/*.json)
 * and calls the serverless /api/fetch-sheet proxy for live Google Sheet refreshes.
 */
(function (root) {
  "use strict";

  const CONFIG_KEY = "proposal_printer_static_config_v1";
  const CACHE_KEY = "proposal_printer_static_cache_v1";

  const DEFAULT_CONFIG = {
    sheet_url: "",
    header_text: "Bismillah ir-Rahman ir-Rahim",
    org_name: "",
    logo_data: "",
    photo_column: "auto",
    photo_column_2: "auto",
    gender_column: "auto",
    male_labels: "",
    female_labels: "",
    print_defaults: {
      print_photo: true,
      hide_contact: false,
      hide_income: false,
      excluded_sections: [],
      excluded_fields: [],
    },
  };

  function mergeConfig(raw) {
    const merged = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    if (raw && typeof raw === "object") {
      Object.keys(raw).forEach((k) => {
        if (k === "print_defaults" && raw.print_defaults && typeof raw.print_defaults === "object") {
          Object.assign(merged.print_defaults, raw.print_defaults);
        } else {
          merged[k] = raw[k];
        }
      });
    }
    return merged;
  }

  async function fetchSeedJson(path) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  async function loadConfig() {
    try {
      const stored = localStorage.getItem(CONFIG_KEY);
      if (stored) return mergeConfig(JSON.parse(stored));
    } catch (_) {}

    const seed = await fetchSeedJson("./data/config.json");
    const cfg = mergeConfig(seed);
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    } catch (_) {}
    return cfg;
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    } catch (_) {}
  }

  async function loadCache() {
    try {
      const stored = localStorage.getItem(CACHE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && Array.isArray(parsed.headers) && Array.isArray(parsed.rows)) {
          return parsed;
        }
      }
    } catch (_) {}

    const seed = await fetchSeedJson("./data/data_cache.json");
    if (seed && Array.isArray(seed.headers) && Array.isArray(seed.rows)) {
      const normalized = {
        headers: seed.headers,
        rows: seed.rows,
        last_fetched: seed.last_fetched || null,
        source_url: seed.source_url || "",
      };
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(normalized));
      } catch (_) {}
      return normalized;
    }
    return { headers: [], rows: [], last_fetched: null, source_url: "" };
  }

  function saveCache(cache) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch (_) {}
  }

  function formatNowIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}:${pad(d.getSeconds())}`;
  }

  function formatPrintedDate() {
    return new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  root.StaticBackend = {
    async getData() {
      const [config, cache] = await Promise.all([loadConfig(), loadCache()]);
      return root.ProposalEngine.buildRecordsPayload(
        cache.headers,
        cache.rows,
        config,
        cache.last_fetched,
        cache.headers.length > 0
      );
    },

    async refresh(overrideUrl) {
      const config = await loadConfig();
      const sheetUrl = String(overrideUrl || config.sheet_url || "").trim();
      if (sheetUrl && sheetUrl !== config.sheet_url) {
        config.sheet_url = sheetUrl;
        saveConfig(config);
      }

      const res = await fetch("/api/fetch-sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheet_url: sheetUrl }),
      });
      const raw = await res.json();
      if (!res.ok || !raw.ok) {
        return { ok: false, error: raw.error || "Failed to fetch Google Sheet." };
      }

      const parsed = root.ProposalEngine.parseCsvRows(raw.csv_text);
      const nowIso = formatNowIso();
      saveCache({
        headers: parsed.headers,
        rows: parsed.rows,
        last_fetched: nowIso,
        source_url: sheetUrl,
      });

      const payload = root.ProposalEngine.buildRecordsPayload(
        parsed.headers,
        parsed.rows,
        config,
        nowIso,
        true
      );
      payload.ok = true;
      return payload;
    },

    async saveSettings(body) {
      const config = await loadConfig();
      [
        "sheet_url",
        "header_text",
        "org_name",
        "logo_data",
        "photo_column",
        "photo_column_2",
        "gender_column",
        "male_labels",
        "female_labels",
      ].forEach((key) => {
        if (typeof body[key] === "string") {
          config[key] = key === "logo_data" ? body[key] : body[key].trim();
        }
      });
      saveConfig(config);

      const cache = await loadCache();
      const payload = root.ProposalEngine.buildRecordsPayload(
        cache.headers,
        cache.rows,
        config,
        cache.last_fetched,
        cache.headers.length > 0
      );
      payload.ok = true;
      return payload;
    },

    async savePrintOptions(body) {
      const config = await loadConfig();
      const d = config.print_defaults;
      if ("print_photo" in body) d.print_photo = Boolean(body.print_photo);
      if ("hide_contact" in body) d.hide_contact = Boolean(body.hide_contact);
      if ("hide_income" in body) d.hide_income = Boolean(body.hide_income);
      if (Array.isArray(body.excluded_sections)) {
        d.excluded_sections = body.excluded_sections.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
      }
      if (Array.isArray(body.excluded_fields)) {
        d.excluded_fields = body.excluded_fields.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
      }
      saveConfig(config);
      return { ok: true, label: "Saved in browser storage" };
    },

    async buildPrintViewData() {
      const [config, cache] = await Promise.all([loadConfig(), loadCache()]);
      const params = new URLSearchParams(window.location.search);
      const idsParam = params.get("ids");
      const idParam = params.get("id");
      const selectedIds = [];

      if (idsParam) {
        idsParam.split(",").forEach((part) => {
          const t = part.trim();
          if (/^\d+$/.test(t)) {
            const idx = parseInt(t, 10);
            if (idx >= 0 && idx < cache.rows.length && !selectedIds.includes(idx)) {
              selectedIds.push(idx);
            }
          }
        });
      } else if (idParam !== null && /^\d+$/.test(idParam.trim())) {
        const idx = parseInt(idParam.trim(), 10);
        if (idx >= 0 && idx < cache.rows.length) selectedIds.push(idx);
      }

      if (!selectedIds.length) {
        return {
          error: "Record not found. Please return to the records list and refresh.",
          config,
          profiles: [],
          isBatch: Boolean(idsParam),
          printedDate: formatPrintedDate(),
        };
      }

      const headers = cache.headers;
      const rows = cache.rows;
      const photoColumns = root.ProposalEngine.detectPhotoColumns(headers, rows, config);
      const colGenders = root.ProposalEngine.classifyColumnGender(headers);
      const genderCol = root.ProposalEngine.detectGenderColumn(headers, rows, config);

      const profiles = selectedIds.map((idx) =>
        root.ProposalEngine.buildProposalProfile(
          idx,
          rows[idx],
          headers,
          photoColumns,
          genderCol,
          colGenders,
          config
        )
      );

      return {
        error: null,
        config,
        profiles,
        isBatch: selectedIds.length > 1 || Boolean(idsParam),
        printedDate: formatPrintedDate(),
      };
    },

    renderProfileCardHtml(profile, config, printedDate, isLast) {
      const headerText = escapeHtml(config.header_text || "Bismillah ir-Rahman ir-Rahim");
      const orgNameHtml = config.org_name
        ? `<p class="cert-org-name">${escapeHtml(config.org_name)}</p>`
        : "";
      const logoHtml = config.logo_data
        ? `<img src="${escapeHtml(config.logo_data)}" alt="Organisation Logo" class="cert-logo" />`
        : "";
      const thumb = profile.photo && profile.photo.thumbnail_url ? profile.photo.thumbnail_url : "";
      const photoImgHtml = thumb
        ? `<img id="photo-img-${profile.row_id}-0" src="${escapeHtml(thumb)}" alt="Candidate Photo" />
           <span class="photo-placeholder-text hidden" id="photo-placeholder-${profile.row_id}-0">Photo<br />(35 &times; 45 mm)</span>`
        : `<img id="photo-img-${profile.row_id}-0" class="hidden" alt="Candidate Photo" />
           <span class="photo-placeholder-text" id="photo-placeholder-${profile.row_id}-0">Photo<br />(35 &times; 45 mm)</span>`;

      const sectionsHtml = (profile.sections || [])
        .map((sec) => {
          const fieldsHtml = (sec.fields || [])
            .map(
              (f) => `
                <div
                  class="proposal-field ${f.is_long ? "field-full" : ""}"
                  data-section-key="${escapeHtml(sec.key)}"
                  data-field-key="${escapeHtml(f.key)}"
                  data-is-contact="${f.is_contact ? "true" : "false"}"
                  data-is-income="${f.is_income ? "true" : "false"}"
                >
                  <span class="proposal-field-label" dir="auto">${escapeHtml(f.label)}</span>
                  <span class="proposal-field-value ${f.is_long ? "value-clamped" : ""}" dir="auto">${escapeHtml(
                f.value
              )}</span>
                </div>`
            )
            .join("");

          return `
            <section class="proposal-section" data-section-key="${escapeHtml(sec.key)}">
              <h2 class="proposal-section-title">${escapeHtml(sec.title)}</h2>
              <div class="proposal-fields-grid">${fieldsHtml}</div>
            </section>`;
        })
        .join("");

      const orgMeta = config.org_name ? ` &bull; ${escapeHtml(config.org_name)}` : "";

      return `
        <article class="a4-proposal ${isLast ? "" : "batch-page-break"}" data-row-id="${profile.row_id}">
          <div class="cert-outer-border">
            <div class="cert-inner-border">
              <div class="proposal-main-content">
                <div class="cert-top-section">
                  <div class="cert-heading-block">
                    ${logoHtml}
                    <p class="cert-bismillah">${headerText}</p>
                    ${orgNameHtml}
                    <h1 class="cert-title">Marriage Proposal Form</h1>
                    <p class="proposal-subtitle gender-subtitle-${escapeHtml(profile.gender.toLowerCase())}">
                      ${escapeHtml(profile.subtitle)}
                    </p>
                  </div>
                  <div class="cert-photos-group" data-photo-wrapper>
                    <div class="cert-photo-slot" data-row-id="${profile.row_id}" data-slot-index="0">
                      <div class="cert-photo-box" id="photo-box-${profile.row_id}-0">
                        ${photoImgHtml}
                      </div>
                      <input type="file" accept="image/*" class="hidden manual-photo-input" id="manual-photo-input-${profile.row_id}-0" data-row-id="${profile.row_id}" />
                      <button type="button" class="btn btn-outline btn-sm cert-upload-btn no-print" data-row-id="${profile.row_id}">
                        Upload photo
                      </button>
                    </div>
                  </div>
                </div>
                <div class="proposal-sections-list">${sectionsHtml}</div>
              </div>
              <footer class="proposal-footer">
                <div class="proposal-footer-meta">
                  <span>Record #${profile.row_id + 1}${orgMeta}</span>
                  <span>Date: ${escapeHtml(printedDate)}</span>
                </div>
                <div class="proposal-footer-sig">
                  <span class="proposal-sig-line">Signature</span>
                </div>
              </footer>
            </div>
          </div>
        </article>`;
    },
  };
})(typeof window !== "undefined" ? window : globalThis);
