/**
 * Marriage Proposal Form Printer - Client-Side Proposal Engine
 * Mirrors app.py's CSV parsing, Google Drive photo extraction, gender detection,
 * filter-column detection, and section grouping for Vercel / Netlify static builds.
 */
(function (root) {
  "use strict";

  const SECTION_ORDER = [
    "Personal Details",
    "Education & Occupation",
    "Family Details",
    "Religious/Sect Details",
    "Contact Details",
    "Partner Preferences",
    "Additional Details",
  ];

  const PREF_EXCLUSION_TOKENS = [
    "prefer",
    "expectation",
    "partner",
    "looking for",
    "desired",
    "match preference",
    "requirement",
    "مطلوبہ",
    "ترجیح",
  ];

  const FAMILY_EXCLUSION_TOKENS = [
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
  ];

  const DRIVE_ID_PATTERNS = [
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{10,})/,
    /drive\.google\.com\/open\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})/,
    /drive\.google\.com\/uc\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})/,
    /drive\.google\.com\/thumbnail\?[^#\s]*\bid=([a-zA-Z0-9_-]{10,})/,
    /lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{10,})/,
  ];

  function hasAny(text, tokens) {
    return tokens.some((tok) => text.includes(tok));
  }

  function stripDuplicateSuffix(header) {
    return String(header || "").replace(/\s*\(\d+\)$/, "").trim();
  }

  function parseCsvRows(csvText) {
    const text = String(csvText || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i += 1;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }

    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    if (!rows.length) {
      throw new Error("The Google Sheet is empty (no rows found).");
    }

    const rawHeaders = rows[0];
    const headers = [];
    const seenCounts = {};
    rawHeaders.forEach((h, idx) => {
      let name = String(h || "").trim() || `Column ${idx + 1}`;
      if (Object.prototype.hasOwnProperty.call(seenCounts, name)) {
        seenCounts[name] += 1;
        name = `${name} (${seenCounts[name]})`;
      } else {
        seenCounts[name] = 1;
      }
      headers.push(name);
    });

    if (!headers.length) {
      throw new Error("No column headers were found in the first row of the sheet.");
    }

    const records = [];
    for (let r = 1; r < rows.length; r += 1) {
      const cells = rows[r];
      if (!cells.some((c) => String(c || "").trim())) continue;
      const rec = {};
      headers.forEach((header, idx) => {
        rec[header] = idx < cells.length ? String(cells[idx] || "").trim() : "";
      });
      records.push(rec);
    }

    return { headers, rows: records };
  }

  function extractDriveFileId(value) {
    if (!value || typeof value !== "string") return null;
    for (const pat of DRIVE_ID_PATTERNS) {
      const m = value.match(pat);
      if (m) return m[1];
    }
    return null;
  }

  function driveThumbnailUrl(fileId) {
    return fileId ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w600` : "";
  }

  function detectPhotoColumns(headers, rows, config) {
    const autoDetected = [];
    headers.forEach((col) => {
      if (rows.some((r) => extractDriveFileId(r[col] || ""))) {
        autoDetected.push(col);
      }
    });
    if (!autoDetected.length) {
      headers.forEach((col) => {
        const low = col.toLowerCase();
        if (low.includes("photo") || low.includes("picture") || low.includes("image")) {
          autoDetected.push(col);
        }
      });
    }

    const col1Setting = (config && config.photo_column) || "auto";
    const col2Setting = (config && config.photo_column_2) || "auto";
    const chosen = [];

    if (col1Setting === "auto") {
      if (autoDetected.length) chosen.push(autoDetected[0]);
    } else if (col1Setting !== "none" && headers.includes(col1Setting)) {
      chosen.push(col1Setting);
    }

    if (col2Setting === "auto") {
      for (const c of autoDetected) {
        if (!chosen.includes(c)) {
          chosen.push(c);
          break;
        }
      }
    } else if (col2Setting !== "none" && headers.includes(col2Setting) && !chosen.includes(col2Setting)) {
      chosen.push(col2Setting);
    }

    if (chosen.length === 1) {
      return [{ column: chosen[0], label: "Photo" }];
    }
    if (chosen.length >= 2) {
      const [c1, c2] = chosen;
      const l1 = c1.toLowerCase();
      const l2 = c2.toLowerCase();
      if (l1.includes("bride") && l2.includes("groom")) {
        return [
          { column: c2, label: "Groom Photo" },
          { column: c1, label: "Bride Photo" },
        ];
      }
      const label1 = l1.includes("groom") || !l1.includes("bride") ? "Groom Photo" : "Bride Photo";
      const label2 = label1 === "Groom Photo" ? "Bride Photo" : "Groom Photo";
      return [
        { column: c1, label: label1 },
        { column: c2, label: label2 },
      ];
    }
    return [];
  }

  function enrichRowPhotos(row, photoColumns) {
    return photoColumns.map((pcol) => {
      const rawVal = row[pcol.column] || "";
      const fileId = extractDriveFileId(rawVal);
      return {
        column: pcol.column,
        label: pcol.label,
        raw_url: rawVal,
        file_id: fileId || "",
        thumbnail_url: fileId ? driveThumbnailUrl(fileId) : "",
      };
    });
  }

  function classifyColumnGender(headers) {
    const baseCounts = {};
    headers.forEach((h) => {
      const base = stripDuplicateSuffix(h).toLowerCase();
      baseCounts[base] = (baseCounts[base] || 0) + 1;
    });

    const colGenders = {};
    headers.forEach((h) => {
      const low = h.toLowerCase();
      if (hasAny(low, PREF_EXCLUSION_TOKENS) || hasAny(low, FAMILY_EXCLUSION_TOKENS)) {
        colGenders[h] = "shared";
        return;
      }
      const isFemale =
        /\b(bride|girl|female|woman|dulhan)\b/.test(low) ||
        low.includes("bride-to-be") ||
        h.includes("لڑکی") ||
        h.includes("دولہن");
      const isMale =
        /\b(groom|boy|male|man|dulha)\b/.test(low) ||
        low.includes("groom-to-be") ||
        h.includes("لڑکا") ||
        h.includes("لڑکے") ||
        h.includes("دولہا");

      if (isFemale && !isMale) colGenders[h] = "female";
      else if (isMale && !isFemale) colGenders[h] = "male";
      else colGenders[h] = "shared";
    });

    let activeGender = null;
    headers.forEach((h) => {
      const explicit = colGenders[h];
      if (explicit === "male" || explicit === "female") {
        activeGender = explicit;
        return;
      }
      const base = stripDuplicateSuffix(h).toLowerCase();
      if (activeGender && baseCounts[base] > 1) {
        colGenders[h] = activeGender;
      } else if (
        hasAny(h.toLowerCase(), [
          "mobile",
          "phone",
          "whatsapp",
          "email",
          "father",
          "religious",
          "maslak",
          "profession",
        ])
      ) {
        activeGender = null;
      }
    });

    return colGenders;
  }

  function parseGenderValue(val, config) {
    const raw = String(val || "").trim();
    if (!raw) return null;
    const low = raw.toLowerCase();
    const cfg = config || {};

    function matchCustom(labelStr) {
      const labels = String(labelStr || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (labels.some((lbl) => low === lbl)) return true;
      labels.sort((a, b) => b.length - a.length);
      return labels.some((lbl) => lbl.length >= 2 && low.includes(lbl));
    }

    const maleCustom = matchCustom(cfg.male_labels);
    const femaleCustom = matchCustom(cfg.female_labels);
    if (femaleCustom && !maleCustom) return "Female";
    if (maleCustom && !femaleCustom) return "Male";

    const isFemale =
      ["f", "female", "bride", "girl", "woman"].includes(low) ||
      /\b(female|bride|girl|woman|ladki|dulhan)\b/.test(low) ||
      raw.includes("لڑکی") ||
      raw.includes("عورت") ||
      raw.includes("دولہن") ||
      raw.includes("خاتون");

    const isMale =
      ["m", "male", "groom", "boy", "man"].includes(low) ||
      /\b(male|groom|boy|man|ladka|dulha)\b/.test(low) ||
      raw.includes("لڑکا") ||
      raw.includes("لڑکے") ||
      raw.includes("مرد") ||
      raw.includes("دولہا");

    if (isFemale && !isMale) return "Female";
    if (isMale && !femaleCustom && !isFemale) return "Male";
    return null;
  }

  function detectGenderColumn(headers, rows, config) {
    const setting = (config && config.gender_column) || "auto";
    if (setting === "none") return null;
    if (setting !== "auto") return headers.includes(setting) ? setting : null;

    const genderHeaderTokens = [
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
    ];
    for (const h of headers) {
      const low = h.toLowerCase();
      if (hasAny(low, PREF_EXCLUSION_TOKENS)) continue;
      if (genderHeaderTokens.some((tok) => low.includes(tok))) return h;
    }

    const nonGenderTokens = [
      ...PREF_EXCLUSION_TOKENS,
      ...FAMILY_EXCLUSION_TOKENS,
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
    ];
    for (const h of headers) {
      const low = h.toLowerCase();
      if (hasAny(low, nonGenderTokens)) continue;
      const rawVals = rows.map((r) => String(r[h] || "").trim()).filter(Boolean);
      if (!rawVals.length) continue;
      const distinct = new Set(rawVals);
      if (distinct.size >= 1 && distinct.size <= 6) {
        const hits = rawVals
          .map((v) => parseGenderValue(v, config))
          .filter((p) => p === "Male" || p === "Female");
        if (hits.length && hits.length / rawVals.length >= 0.8) {
          return h;
        }
      }
    }
    return null;
  }

  function detectRecordGender(row, headers, genderCol, colGenders, config) {
    if (genderCol) {
      const parsed = parseGenderValue(row[genderCol] || "", config);
      if (parsed === "Male" || parsed === "Female") return parsed;
    }
    let maleHits = 0;
    let femaleHits = 0;
    headers.forEach((h) => {
      if (!String(row[h] || "").trim()) return;
      if (colGenders[h] === "male") maleHits += 1;
      else if (colGenders[h] === "female") femaleHits += 1;
    });
    if (maleHits > femaleHits) return "Male";
    if (femaleHits > maleHits) return "Female";
    return "Unknown";
  }

  function detectFilterColumns(headers) {
    const groups = {
      age: [],
      city: [],
      education: [],
      occupation: [],
      marital_status: [],
      sect: [],
    };
    headers.forEach((h) => {
      const low = h.toLowerCase();
      if (hasAny(low, PREF_EXCLUSION_TOKENS) || hasAny(low, FAMILY_EXCLUSION_TOKENS)) return;
      if ((/\bage\b/.test(low) || h.includes("عمر")) && !low.includes("dob") && !low.includes("birth")) {
        groups.age.push(h);
      } else if (
        ["city", "location", "area", "town", "village", "residence", "شہر", "علاقہ"].some((k) =>
          low.includes(k)
        ) &&
        !low.includes("workplace") &&
        !h.includes("رہائش")
      ) {
        groups.city.push(h);
      } else if (["educat", "qualif", "degree", "تعلیم", "سند"].some((k) => low.includes(k))) {
        groups.education.push(h);
      } else if (
        ["occupat", "profess", "employ", "job", "business", "career", "پیشہ", "ملازمت", "کاروبار"].some((k) =>
          low.includes(k)
        ) &&
        !low.includes("workplace")
      ) {
        groups.occupation.push(h);
      } else if (["marital", "marriage status", "ازدواجی"].some((k) => low.includes(k))) {
        groups.marital_status.push(h);
      } else if (["sect", "maslak", "fiqh", "denomination", "مسلک"].some((k) => low.includes(k))) {
        groups.sect.push(h);
      }
    });
    return groups;
  }

  function classifyFieldSection(header) {
    const low = header.toLowerCase();
    if (hasAny(low, PREF_EXCLUSION_TOKENS) || ["special condition", "شرط"].some((k) => low.includes(k))) {
      return "Partner Preferences";
    }
    if (
      [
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
      ].some((k) => low.includes(k))
    ) {
      return "Contact Details";
    }
    if (
      hasAny(low, FAMILY_EXCLUSION_TOKENS) ||
      ["family", "sibling", "residence", "house", "home", "native", "caste", "biradari", "خاندان", "رہائش", "مکان"].some(
        (k) => low.includes(k)
      )
    ) {
      return "Family Details";
    }
    if (
      [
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
      ].some((k) => low.includes(k))
    ) {
      return "Religious/Sect Details";
    }
    if (
      [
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
      ].some((k) => low.includes(k))
    ) {
      return "Education & Occupation";
    }
    if (
      [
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
      ].some((k) => low.includes(k))
    ) {
      return "Personal Details";
    }
    return "Additional Details";
  }

  function isContactField(header) {
    const low = header.toLowerCase();
    return [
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
    ].some((k) => low.includes(k));
  }

  function isIncomeField(header) {
    const low = header.toLowerCase();
    return ["income", "salary", "earning", "ctc", "package", "pay", "آمدنی", "تنخواہ"].some((k) =>
      low.includes(k)
    );
  }

  function isLongField(header, value) {
    if (value.length >= 75 || value.includes("\n")) return true;
    const low = header.toLowerCase();
    return [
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
    ].some((k) => low.includes(k));
  }

  function pickSingleProposalPhoto(photos, gender) {
    if (!photos.length) {
      return { column: "", label: "Photo", raw_url: "", file_id: "", thumbnail_url: "" };
    }
    if (photos.length === 1) return photos[0];
    for (const p of photos) {
      if (p.thumbnail_url || p.raw_url) return p;
    }
    const target = gender === "Male" ? "groom" : gender === "Female" ? "bride" : "";
    if (target) {
      const match = photos.find((p) => `${p.label} ${p.column}`.toLowerCase().includes(target));
      if (match) return match;
    }
    return photos[0];
  }

  function buildProposalProfile(rowId, row, headers, photoColumns, genderCol, colGenders, config) {
    const gender = detectRecordGender(row, headers, genderCol, colGenders, config);
    const subtitle =
      gender === "Male"
        ? "Groom Profile"
        : gender === "Female"
        ? "Bride Profile"
        : "Candidate Profile";
    const photos = enrichRowPhotos(row, photoColumns);
    const photo = pickSingleProposalPhoto(photos, gender);
    const photoColNames = new Set(photoColumns.map((p) => p.column));

    const grouped = {};
    SECTION_ORDER.forEach((s) => {
      grouped[s] = [];
    });

    headers.forEach((h) => {
      if (photoColNames.has(h) || (genderCol && h === genderCol)) return;
      const val = String(row[h] || "").trim();
      if (!val) return;
      const cg = colGenders[h] || "shared";
      if (gender === "Male" && cg === "female") return;
      if (gender === "Female" && cg === "male") return;

      const label = stripDuplicateSuffix(h);
      const section = classifyFieldSection(label);
      grouped[section].push({
        key: label.toLowerCase(),
        raw_header: h,
        label,
        value: val,
        is_contact: isContactField(label) || section === "Contact Details",
        is_income: isIncomeField(label),
        is_long: isLongField(label, val),
      });
    });

    const sections = SECTION_ORDER.filter((sec) => grouped[sec].length > 0).map((sec) => ({
      title: sec,
      key: sec.toLowerCase(),
      fields: grouped[sec],
    }));

    return { row_id: rowId, gender, subtitle, photo, sections };
  }

  function buildRecordsPayload(headers, rows, config, lastFetched, hasCache) {
    const photoColumns = detectPhotoColumns(headers, rows, config);
    const colGenders = classifyColumnGender(headers);
    const genderCol = detectGenderColumn(headers, rows, config);
    const filterColumns = detectFilterColumns(headers);
    const rowsPhotos = rows.map((r) => enrichRowPhotos(r, photoColumns));
    const rowsGender = rows.map((r) => detectRecordGender(r, headers, genderCol, colGenders, config));

    const payload = {
      config,
      headers,
      rows,
      rows_photos: rowsPhotos,
      rows_gender: rowsGender,
      col_genders: colGenders,
      gender_col: genderCol || "",
      filter_columns: filterColumns,
      photo_columns: photoColumns,
    };
    if (lastFetched !== undefined) payload.last_fetched = lastFetched;
    if (hasCache !== undefined) payload.has_cache = hasCache;
    return payload;
  }

  const api = {
    parseCsvRows,
    buildProposalProfile,
    buildRecordsPayload,
    detectPhotoColumns,
    classifyColumnGender,
    detectGenderColumn,
  };

  root.ProposalEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
