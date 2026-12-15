/**
 * Marriage Proposal Form Printer - Frontend Logic (Vanilla JS)
 * Handles fetching cached/live Google Sheet records, gender-aware filtering,
 * auto-generated column filters, localStorage persistence, multi-select print,
 * viewing details, manual photo fallback uploads, and settings persistence.
 */

(function () {
  "use strict";

  const FILTER_STORAGE_KEY = "proposal_printer_filters_v1";

  const FILTER_DEFS = [
    { key: "city", label: "City / Location" },
    { key: "education", label: "Education" },
    { key: "occupation", label: "Occupation" },
    { key: "marital_status", label: "Marital Status" },
    { key: "sect", label: "Sect / Maslak" },
  ];

  const state = {
    config: {},
    headers: [],
    rows: [],
    rowsPhotos: [],
    rowsGender: [],
    colGenders: {},
    genderCol: "",
    filterColumns: {},
    photoColumns: [],
    lastFetched: null,
    genderTab: "all",
    searchQuery: "",
    ageMin: "",
    ageMax: "",
    columnFilters: {
      city: "",
      education: "",
      occupation: "",
      marital_status: "",
      sect: "",
    },
    sortColumn: "",
    sortAsc: true,
    selectedRows: new Set(),
    pendingLogoData: "",
  };

  // DOM References
  const el = {
    statusBanner: document.getElementById("status-banner"),
    btnRefresh: document.getElementById("btn-refresh"),
    btnEmptyFetch: document.getElementById("btn-empty-fetch"),
    btnToggleSettings: document.getElementById("btn-toggle-settings"),
    btnCloseSettings: document.getElementById("btn-close-settings"),
    settingsPanel: document.getElementById("settings-panel"),
    settingsForm: document.getElementById("settings-form"),
    inputSheetUrl: document.getElementById("input-sheet-url"),
    btnSaveAndFetch: document.getElementById("btn-save-and-fetch"),
    inputHeaderText: document.getElementById("input-header-text"),
    inputOrgName: document.getElementById("input-org-name"),
    selectPhotoCol1: document.getElementById("select-photo-col-1"),
    selectPhotoCol2: document.getElementById("select-photo-col-2"),
    selectGenderCol: document.getElementById("select-gender-col"),
    inputMaleLabels: document.getElementById("input-male-labels"),
    inputFemaleLabels: document.getElementById("input-female-labels"),
    inputLogoFile: document.getElementById("input-logo-file"),
    logoPreviewWrap: document.getElementById("logo-preview-wrap"),
    logoPreviewImg: document.getElementById("logo-preview-img"),
    btnRemoveLogo: document.getElementById("btn-remove-logo"),
    genderTabs: document.querySelectorAll(".gender-tab"),
    countAll: document.getElementById("count-all"),
    countMale: document.getElementById("count-male"),
    countFemale: document.getElementById("count-female"),
    btnPrintSelected: document.getElementById("btn-print-selected"),
    selectedCount: document.getElementById("selected-count"),
    btnClearFilters: document.getElementById("btn-clear-filters"),
    recordsLayout: document.getElementById("records-layout"),
    btnToggleFilters: document.getElementById("btn-toggle-filters"),
    sidebarFilterCount: document.getElementById("sidebar-filter-count"),
    searchInput: document.getElementById("search-input"),
    sortColumn: document.getElementById("sort-column"),
    btnSortDir: document.getElementById("btn-sort-dir"),
    filterPanel: document.getElementById("filter-panel"),
    dynamicFiltersBar: document.getElementById("dynamic-filters-bar"),
    activeFilterCount: document.getElementById("active-filter-count"),
    activeFilterChips: document.getElementById("active-filter-chips"),
    statTotal: document.getElementById("stat-total"),
    statFiltered: document.getElementById("stat-filtered"),
    statLastFetched: document.getElementById("stat-last-fetched"),
    statPhotoCols: document.getElementById("stat-photo-cols"),
    statGenderCol: document.getElementById("stat-gender-col"),
    emptyState: document.getElementById("empty-state"),
    tableWrapper: document.getElementById("table-wrapper"),
    tableHead: document.getElementById("table-head"),
    tableBody: document.getElementById("table-body"),
    viewModal: document.getElementById("view-modal"),
    btnCloseModal: document.getElementById("btn-close-modal"),
    btnModalCloseFooter: document.getElementById("btn-modal-close-footer"),
    btnModalPrint: document.getElementById("btn-modal-print"),
    modalTitle: document.getElementById("modal-title"),
    modalGenderBadge: document.getElementById("modal-gender-badge"),
    modalPhotos: document.getElementById("modal-photos"),
    modalFieldsBody: document.getElementById("modal-fields-body"),
  };

  // -------------------------------------------------------------------------
  // Helpers & Local Storage Persistence
  // -------------------------------------------------------------------------

  function showBanner(message, type) {
    el.statusBanner.textContent = message;
    el.statusBanner.className = `alert alert-${type || "info"}`;
    el.statusBanner.classList.remove("hidden");
  }

  function hideBanner() {
    el.statusBanner.classList.add("hidden");
  }

  function stripDuplicateSuffix(header) {
    return String(header || "").replace(/\s*\(\d+\)$/, "").trim();
  }

  function getManualPhotoKey(rowIndex, slotIndex) {
    return `nikah_manual_photo_${rowIndex}_${slotIndex}`;
  }

  function getManualPhoto(rowIndex, slotIndex) {
    try {
      return sessionStorage.getItem(getManualPhotoKey(rowIndex, slotIndex)) || "";
    } catch (_) {
      return "";
    }
  }

  function setManualPhoto(rowIndex, slotIndex, dataUrl) {
    try {
      sessionStorage.setItem(getManualPhotoKey(rowIndex, slotIndex), dataUrl);
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function setLoading(isLoading) {
    el.btnRefresh.disabled = isLoading;
    el.btnSaveAndFetch.disabled = isLoading;
    if (el.btnEmptyFetch) el.btnEmptyFetch.disabled = isLoading;
    el.btnRefresh.textContent = isLoading ? "Fetching..." : "↻ Refresh Data";
  }

  function saveFiltersToStorage() {
    try {
      const payload = {
        genderTab: state.genderTab,
        searchQuery: state.searchQuery,
        ageMin: state.ageMin,
        ageMax: state.ageMax,
        columnFilters: state.columnFilters,
        sortColumn: state.sortColumn,
        sortAsc: state.sortAsc,
      };
      localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Ignore storage failures
    }
  }

  function loadFiltersFromStorage() {
    try {
      const raw = localStorage.getItem(FILTER_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        if (["all", "Male", "Female"].includes(saved.genderTab)) {
          state.genderTab = saved.genderTab;
        }
        if (typeof saved.searchQuery === "string") {
          state.searchQuery = saved.searchQuery;
          el.searchInput.value = saved.searchQuery;
        }
        if (typeof saved.ageMin === "string" || typeof saved.ageMin === "number") {
          state.ageMin = String(saved.ageMin);
        }
        if (typeof saved.ageMax === "string" || typeof saved.ageMax === "number") {
          state.ageMax = String(saved.ageMax);
        }
        if (saved.columnFilters && typeof saved.columnFilters === "object") {
          FILTER_DEFS.forEach((def) => {
            if (typeof saved.columnFilters[def.key] === "string") {
              state.columnFilters[def.key] = saved.columnFilters[def.key];
            }
          });
        }
        if (typeof saved.sortColumn === "string") {
          state.sortColumn = saved.sortColumn;
        }
        if (typeof saved.sortAsc === "boolean") {
          state.sortAsc = saved.sortAsc;
        }
      }
    } catch (_) {
      // Ignore malformed localStorage data
    }
  }

  function getRowFieldValues(row, cols) {
    const vals = [];
    (cols || []).forEach((c) => {
      const v = String(row[c] || "").trim();
      if (v) vals.push(v);
    });
    return vals;
  }

  function parseNumericAge(raw) {
    if (!raw) return null;
    const m = String(raw).match(/\d+(\.\d+)?/);
    if (!m) return null;
    const num = parseFloat(m[0]);
    return Number.isFinite(num) && num >= 1 && num <= 120 ? num : null;
  }

  function createGenderBadge(gender) {
    const span = document.createElement("span");
    const norm = gender === "Male" || gender === "Female" ? gender : "Unknown";
    span.className = `gender-badge gender-${norm.toLowerCase()}`;
    span.textContent = norm;
    return span;
  }

  function pickRowPhoto(rowIndex) {
    const photos = state.rowsPhotos[rowIndex] || [];
    const gender = state.rowsGender[rowIndex] || "Unknown";
    const manual0 = getManualPhoto(rowIndex, 0);
    if (manual0) return { thumbnail_url: manual0, label: "Photo" };
    if (!photos.length) return null;
    for (const p of photos) {
      if (p.thumbnail_url) return p;
    }
    const target = gender === "Male" ? "groom" : gender === "Female" ? "bride" : "";
    if (target) {
      const match = photos.find((p) =>
        `${p.label} ${p.column}`.toLowerCase().includes(target)
      );
      if (match) return match;
    }
    return photos[0];
  }

  function getSinglePrintUrl(rowIndex) {
    return window.StaticBackend ? `print.html?id=${rowIndex}` : `/print/${rowIndex}`;
  }

  function getBatchPrintUrl(ids) {
    const joined = encodeURIComponent(ids.join(","));
    return window.StaticBackend ? `print.html?ids=${joined}` : `/print/batch?ids=${joined}`;
  }

  // -------------------------------------------------------------------------
  // Data Loading & API Calls
  // -------------------------------------------------------------------------

  async function loadInitialData() {
    loadFiltersFromStorage();
    try {
      const data = window.StaticBackend
        ? await window.StaticBackend.getData()
        : await (await fetch("/api/data")).json();
      applyServerData(data);

      if (!data.has_cache) {
        el.settingsPanel.classList.remove("hidden");
      }
    } catch (err) {
      showBanner("Could not reach the local server: " + err.message, "error");
    }
  }

  async function refreshFromSheet(overrideUrl) {
    hideBanner();
    setLoading(true);
    try {
      let data;
      if (window.StaticBackend) {
        try {
          data = await window.StaticBackend.refresh(overrideUrl);
        } catch (netErr) {
          showBanner(
            "Network error while refreshing from Google Sheets. Showing cached records if available.",
            "error"
          );
          return;
        }
      } else {
        const payload = {};
        if (typeof overrideUrl === "string" && overrideUrl.trim()) {
          payload.sheet_url = overrideUrl.trim();
        }
        let res;
        try {
          res = await fetch("/api/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        } catch (netErr) {
          showBanner(
            "Could not reach the local server (make sure 'python app.py' is running). Showing cached records if available.",
            "error"
          );
          return;
        }

        try {
          data = await res.json();
        } catch (parseErr) {
          showBanner(
            `Server returned an unexpected response (HTTP ${res.status}).`,
            "error"
          );
          return;
        }

        if (!res.ok || !data.ok) {
          showBanner(data.error || "Failed to fetch Google Sheet.", "error");
          return;
        }
      }

      if (!data.ok) {
        showBanner(data.error || "Failed to fetch Google Sheet.", "error");
        return;
      }

      state.selectedRows.clear();
      applyServerData(data);
      showBanner(`Loaded ${data.rows.length} record(s) from Google Sheets.`, "success");
    } catch (err) {
      showBanner("Error updating display: " + err.message, "error");
    } finally {
      setLoading(false);
    }
  }

  async function saveSettings(andFetch) {
    const sheetUrl = el.inputSheetUrl.value.trim();
    const payload = {
      sheet_url: sheetUrl,
      header_text: el.inputHeaderText.value.trim() || "Bismillah ir-Rahman ir-Rahim",
      org_name: el.inputOrgName.value.trim(),
      photo_column: el.selectPhotoCol1.value,
      photo_column_2: el.selectPhotoCol2.value,
      gender_column: el.selectGenderCol.value,
      male_labels: el.inputMaleLabels.value.trim(),
      female_labels: el.inputFemaleLabels.value.trim(),
      logo_data: state.pendingLogoData,
    };

    try {
      let data;
      if (window.StaticBackend) {
        data = await window.StaticBackend.saveSettings(payload);
      } else {
        const res = await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        data = await res.json();
        if (!res.ok || !data.ok) {
          showBanner(data.error || "Could not save settings.", "error");
          return;
        }
      }

      applyServerData({
        ...data,
        headers: data.headers || state.headers,
        rows: data.rows || state.rows,
        last_fetched: data.last_fetched !== undefined ? data.last_fetched : state.lastFetched,
      });

      if (andFetch) {
        await refreshFromSheet(sheetUrl);
      } else {
        showBanner(
          window.StaticBackend ? "Settings saved in browser storage." : "Settings saved to config.json.",
          "success"
        );
      }
    } catch (err) {
      showBanner("Error saving settings: " + err.message, "error");
    }
  }

  function applyServerData(data) {
    state.config = data.config || {};
    state.headers = data.headers || [];
    state.rows = data.rows || [];
    state.rowsPhotos = data.rows_photos || [];
    state.rowsGender = data.rows_gender || [];
    state.colGenders = data.col_genders || {};
    state.genderCol = data.gender_col || "";
    state.filterColumns = data.filter_columns || {};
    state.photoColumns = data.photo_columns || [];
    if (data.last_fetched !== undefined) state.lastFetched = data.last_fetched;

    // Drop any out-of-range selected row indices
    state.selectedRows.forEach((idx) => {
      if (idx < 0 || idx >= state.rows.length) state.selectedRows.delete(idx);
    });

    populateSettingsForm();
    populateColumnSelectors();
    buildDynamicFilters();
    syncGenderTabButtons();
    updateSortButtonLabel();
    renderGenderCounts();
    renderTable();
    updateSelectedPrintButton();
  }

  // -------------------------------------------------------------------------
  // Settings Form & Column Dropdowns
  // -------------------------------------------------------------------------

  function populateSettingsForm() {
    el.inputSheetUrl.value = state.config.sheet_url || "";
    el.inputHeaderText.value =
      state.config.header_text || "Bismillah ir-Rahman ir-Rahim";
    el.inputOrgName.value = state.config.org_name || "";
    el.inputMaleLabels.value = state.config.male_labels || "";
    el.inputFemaleLabels.value = state.config.female_labels || "";
    state.pendingLogoData = state.config.logo_data || "";

    if (state.pendingLogoData) {
      el.logoPreviewImg.src = state.pendingLogoData;
      el.logoPreviewWrap.classList.remove("hidden");
    } else {
      el.logoPreviewImg.removeAttribute("src");
      el.logoPreviewWrap.classList.add("hidden");
    }
  }

  function populateColumnSelectors() {
    const fillSelect = (selectEl, autoLabel, noneLabel, currentValue) => {
      selectEl.innerHTML = "";
      const optAuto = document.createElement("option");
      optAuto.value = "auto";
      optAuto.textContent = autoLabel;
      selectEl.appendChild(optAuto);

      const optNone = document.createElement("option");
      optNone.value = "none";
      optNone.textContent = noneLabel;
      selectEl.appendChild(optNone);

      state.headers.forEach((h) => {
        const opt = document.createElement("option");
        opt.value = h;
        opt.textContent = h;
        selectEl.appendChild(opt);
      });

      selectEl.value = currentValue || "auto";
      if (!selectEl.value) selectEl.value = "auto";
    };

    fillSelect(
      el.selectPhotoCol1,
      "Auto-detect Google Drive links",
      "None",
      state.config.photo_column || "auto"
    );
    fillSelect(
      el.selectPhotoCol2,
      "Auto-detect second photo column",
      "None (single photo column)",
      state.config.photo_column_2 || "auto"
    );
    fillSelect(
      el.selectGenderCol,
      "Auto-detect (or infer from filled columns)",
      "None (always infer from filled columns)",
      state.config.gender_column || "auto"
    );

    // Sort Column dropdown
    const prevSort = state.sortColumn;
    el.sortColumn.innerHTML = '<option value="">Default order</option>';
    state.headers.forEach((h) => {
      const opt = document.createElement("option");
      opt.value = h;
      opt.textContent = h;
      el.sortColumn.appendChild(opt);
    });
    if (prevSort && state.headers.includes(prevSort)) {
      el.sortColumn.value = prevSort;
    } else {
      state.sortColumn = "";
    }
  }

  // -------------------------------------------------------------------------
  // Auto-Generated Column Filters & Gender Tabs
  // -------------------------------------------------------------------------

  function buildDynamicFilters() {
    el.dynamicFiltersBar.innerHTML = "";
    if (!state.rows.length) {
      el.dynamicFiltersBar.classList.add("hidden");
      renderActiveFilters();
      return;
    }

    let createdCount = 0;

    // 1. Age Range Filter (Min / Max) if age column(s) detected
    const ageCols = state.filterColumns.age || [];
    if (ageCols.length > 0) {
      const group = document.createElement("div");
      group.className = "filter-item filter-age-group";

      const label = document.createElement("label");
      label.textContent = "Age Range";
      group.appendChild(label);

      const rangeRow = document.createElement("div");
      rangeRow.className = "age-range-inputs";

      const minInput = document.createElement("input");
      minInput.id = "filter-age-min";
      minInput.type = "number";
      minInput.min = "1";
      minInput.max = "120";
      minInput.placeholder = "Min";
      minInput.setAttribute("aria-label", "Minimum age");
      minInput.value = state.ageMin;
      minInput.addEventListener("input", () => {
        state.ageMin = minInput.value;
        saveFiltersToStorage();
        renderTable();
      });

      const dash = document.createElement("span");
      dash.className = "age-dash";
      dash.textContent = "–";

      const maxInput = document.createElement("input");
      maxInput.id = "filter-age-max";
      maxInput.type = "number";
      maxInput.min = "1";
      maxInput.max = "120";
      maxInput.placeholder = "Max";
      maxInput.setAttribute("aria-label", "Maximum age");
      maxInput.value = state.ageMax;
      maxInput.addEventListener("input", () => {
        state.ageMax = maxInput.value;
        saveFiltersToStorage();
        renderTable();
      });
      label.setAttribute("for", minInput.id);

      rangeRow.appendChild(minInput);
      rangeRow.appendChild(dash);
      rangeRow.appendChild(maxInput);
      group.appendChild(rangeRow);
      el.dynamicFiltersBar.appendChild(group);
      createdCount += 1;
    }

    // 2. Categorical / Text Filters (City, Education, Occupation, Marital Status, Sect)
    FILTER_DEFS.forEach((def) => {
      const cols = state.filterColumns[def.key] || [];
      if (!cols.length) return;

      const distinctSet = new Set();
      state.rows.forEach((row) => {
        getRowFieldValues(row, cols).forEach((v) => distinctSet.add(v));
      });
      if (distinctSet.size === 0) return;

      const distinctValues = Array.from(distinctSet).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
      );

      const group = document.createElement("div");
      group.className = "filter-item";

      const label = document.createElement("label");
      const inputId = `filter-${def.key}`;
      label.setAttribute("for", inputId);
      label.textContent = def.label;
      group.appendChild(label);

      if (distinctValues.length <= 25) {
        const select = document.createElement("select");
        select.id = inputId;
        select.setAttribute("aria-label", def.label);

        const allOpt = document.createElement("option");
        allOpt.value = "";
        allOpt.textContent = "Any";
        select.appendChild(allOpt);

        distinctValues.forEach((val) => {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = val;
          select.appendChild(opt);
        });

        // Reset stale saved filter if option doesn't exist in this sheet
        const savedVal = state.columnFilters[def.key] || "";
        if (savedVal && distinctValues.includes(savedVal)) {
          select.value = savedVal;
        } else {
          state.columnFilters[def.key] = "";
          select.value = "";
        }

        select.addEventListener("change", () => {
          state.columnFilters[def.key] = select.value;
          saveFiltersToStorage();
          renderTable();
        });
        group.appendChild(select);
      } else {
        const input = document.createElement("input");
        input.id = inputId;
        input.type = "text";
        input.placeholder = `Type or choose ${def.label.toLowerCase()}...`;
        input.value = state.columnFilters[def.key] || "";
        input.setAttribute("aria-label", def.label);
        input.setAttribute("list", `${inputId}-list`);

        const datalist = document.createElement("datalist");
        datalist.id = `${inputId}-list`;
        distinctValues.slice(0, 80).forEach((val) => {
          const opt = document.createElement("option");
          opt.value = val;
          datalist.appendChild(opt);
        });

        input.addEventListener("input", () => {
          state.columnFilters[def.key] = input.value;
          saveFiltersToStorage();
          renderTable();
        });
        group.appendChild(input);
        group.appendChild(datalist);
      }

      el.dynamicFiltersBar.appendChild(group);
      createdCount += 1;
    });

    if (createdCount > 0) {
      el.dynamicFiltersBar.classList.remove("hidden");
    } else {
      el.dynamicFiltersBar.classList.add("hidden");
    }
    renderActiveFilters();
  }

  function renderGenderCounts() {
    let male = 0;
    let female = 0;
    state.rowsGender.forEach((g) => {
      if (g === "Male") male += 1;
      else if (g === "Female") female += 1;
    });
    el.countAll.textContent = String(state.rows.length);
    el.countMale.textContent = String(male);
    el.countFemale.textContent = String(female);
  }

  function syncGenderTabButtons() {
    el.genderTabs.forEach((btn) => {
      const isMatch = btn.dataset.gender === state.genderTab;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-selected", isMatch ? "true" : "false");
    });
  }

  function clearAllFilters() {
    state.genderTab = "all";
    state.searchQuery = "";
    state.ageMin = "";
    state.ageMax = "";
    FILTER_DEFS.forEach((def) => {
      state.columnFilters[def.key] = "";
    });

    el.searchInput.value = "";
    syncGenderTabButtons();
    buildDynamicFilters();
    saveFiltersToStorage();
    renderTable();
  }

  function getActiveFilters() {
    const active = [];
    if (state.genderTab !== "all") {
      active.push({ label: `Gender: ${state.genderTab}`, type: "gender" });
    }
    if (state.searchQuery.trim()) {
      active.push({ label: `Search: ${state.searchQuery.trim()}`, type: "search" });
    }
    if (state.ageMin || state.ageMax) {
      active.push({
        label: `Age: ${state.ageMin || "Any"}–${state.ageMax || "Any"}`,
        type: "age",
      });
    }
    FILTER_DEFS.forEach((def) => {
      const value = (state.columnFilters[def.key] || "").trim();
      if (value) active.push({ label: `${def.label}: ${value}`, type: "column", key: def.key });
    });
    return active;
  }

  function renderActiveFilters() {
    const active = getActiveFilters();
    el.activeFilterCount.textContent = active.length
      ? `${active.length} active ${active.length === 1 ? "filter" : "filters"}`
      : "No active filters";
    el.sidebarFilterCount.textContent = String(active.length);
    el.sidebarFilterCount.classList.toggle("hidden", active.length === 0);
    el.activeFilterChips.innerHTML = "";
    el.btnClearFilters.disabled = active.length === 0;

    active.forEach((filter) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "active-filter-chip";
      chip.dataset.filterType = filter.type;
      if (filter.key) chip.dataset.filterKey = filter.key;
      chip.setAttribute("aria-label", `Remove ${filter.label} filter`);
      chip.textContent = `${filter.label} ×`;
      chip.addEventListener("click", () => removeActiveFilter(filter.type, filter.key));
      el.activeFilterChips.appendChild(chip);
    });

    el.activeFilterChips.classList.toggle("hidden", active.length === 0);
    el.filterPanel.classList.toggle(
      "hidden",
      !state.rows.length ||
        (el.dynamicFiltersBar.classList.contains("hidden") && active.length === 0)
    );
  }

  function removeActiveFilter(type, key) {
    if (type === "gender") {
      state.genderTab = "all";
      syncGenderTabButtons();
    } else if (type === "search") {
      state.searchQuery = "";
      el.searchInput.value = "";
    } else if (type === "age") {
      state.ageMin = "";
      state.ageMax = "";
    } else if (type === "column" && key) {
      state.columnFilters[key] = "";
    }

    buildDynamicFilters();
    saveFiltersToStorage();
    renderTable();
  }

  // -------------------------------------------------------------------------
  // Filtering, Sorting & Rendering Table
  // -------------------------------------------------------------------------

  function rowMatchesFilters(rowIndex) {
    const row = state.rows[rowIndex];
    const gender = state.rowsGender[rowIndex] || "Unknown";

    // 1. Gender Tab
    if (state.genderTab !== "all" && gender !== state.genderTab) {
      return false;
    }

    // 2. Age Range
    const minAge = state.ageMin !== "" ? parseFloat(state.ageMin) : null;
    const maxAge = state.ageMax !== "" ? parseFloat(state.ageMax) : null;
    if ((minAge !== null && !Number.isNaN(minAge)) || (maxAge !== null && !Number.isNaN(maxAge))) {
      const ageCols = state.filterColumns.age || [];
      const vals = getRowFieldValues(row, ageCols);
      let rowAge = null;
      for (const v of vals) {
        rowAge = parseNumericAge(v);
        if (rowAge !== null) break;
      }
      if (rowAge === null) return false;
      if (minAge !== null && !Number.isNaN(minAge) && rowAge < minAge) return false;
      if (maxAge !== null && !Number.isNaN(maxAge) && rowAge > maxAge) return false;
    }

    // 3. Categorical / Text Filters (AND logic)
    for (const def of FILTER_DEFS) {
      const filterVal = (state.columnFilters[def.key] || "").trim().toLowerCase();
      if (!filterVal) continue;
      const cols = state.filterColumns[def.key] || [];
      const rowVals = getRowFieldValues(row, cols).map((v) => v.toLowerCase());
      const selectEl = document.getElementById(`filter-${def.key}`);
      const isSelect = selectEl && selectEl.tagName === "SELECT";
      const matched = isSelect
        ? rowVals.some((v) => v === filterVal)
        : rowVals.some((v) => v.includes(filterVal));
      if (!matched) return false;
    }

    // 4. Global Search (AND logic)
    const query = state.searchQuery.trim().toLowerCase();
    if (query) {
      const matchesText =
        gender.toLowerCase().includes(query) ||
        state.headers.some((h) =>
          String(row[h] || "").toLowerCase().includes(query)
        );
      if (!matchesText) return false;
    }

    return true;
  }

  function getFilteredAndSortedIndices() {
    let indices = state.rows.map((_, idx) => idx).filter(rowMatchesFilters);

    if (state.sortColumn && state.headers.includes(state.sortColumn)) {
      const col = state.sortColumn;
      const dir = state.sortAsc ? 1 : -1;
      indices.sort((a, b) => {
        const valA = String(state.rows[a][col] || "").trim();
        const valB = String(state.rows[b][col] || "").trim();
        return (
          valA.localeCompare(valB, undefined, {
            numeric: true,
            sensitivity: "base",
          }) * dir
        );
      });
    }

    return indices;
  }

  function renderStats(filteredCount) {
    el.statTotal.textContent = String(state.rows.length);
    el.statFiltered.textContent = String(filteredCount);
    el.statLastFetched.textContent = state.lastFetched || "Never";

    if (state.photoColumns.length > 0) {
      const names = state.photoColumns.map((p) => p.column).join(", ");
      el.statPhotoCols.textContent = `Photo: ${names}`;
      el.statPhotoCols.classList.remove("hidden");
    } else {
      el.statPhotoCols.classList.add("hidden");
    }

    if (state.genderCol) {
      el.statGenderCol.textContent = `Gender col: ${state.genderCol}`;
      el.statGenderCol.classList.remove("hidden");
    } else {
      el.statGenderCol.classList.add("hidden");
    }
  }

  function updateSelectedPrintButton() {
    const count = state.selectedRows.size;
    el.selectedCount.textContent = String(count);
    el.btnPrintSelected.classList.toggle("hidden", count === 0);
  }

  function renderTable() {
    renderActiveFilters();
    if (!state.headers.length || !state.rows.length) {
      el.emptyState.classList.remove("hidden");
      el.tableWrapper.classList.add("hidden");
      renderStats(0);
      return;
    }

    el.emptyState.classList.add("hidden");
    el.tableWrapper.classList.remove("hidden");

    const indices = getFilteredAndSortedIndices();
    renderStats(indices.length);

    // Table Header
    const headRow = document.createElement("tr");

    // Select-all checkbox header
    const thCheck = document.createElement("th");
    thCheck.className = "no-sort col-select";
    const selectAllCb = document.createElement("input");
    selectAllCb.type = "checkbox";
    selectAllCb.title = "Select all visible records";
    selectAllCb.ariaLabel = "Select all visible records";
    selectAllCb.checked =
      indices.length > 0 && indices.every((idx) => state.selectedRows.has(idx));
    selectAllCb.addEventListener("change", () => {
      if (selectAllCb.checked) {
        indices.forEach((idx) => state.selectedRows.add(idx));
      } else {
        indices.forEach((idx) => state.selectedRows.delete(idx));
      }
      updateSelectedPrintButton();
      renderTable();
    });
    thCheck.appendChild(selectAllCb);
    headRow.appendChild(thCheck);

    const thActions = document.createElement("th");
    thActions.className = "no-sort";
    thActions.textContent = "Actions";
    headRow.appendChild(thActions);

    const thGender = document.createElement("th");
    thGender.className = "no-sort";
    thGender.textContent = "Gender";
    headRow.appendChild(thGender);

    if (state.photoColumns.length > 0) {
      const thPhoto = document.createElement("th");
      thPhoto.className = "no-sort";
      thPhoto.textContent = "Photo";
      headRow.appendChild(thPhoto);
    }

    state.headers.forEach((h) => {
      const th = document.createElement("th");
      const indicator =
        state.sortColumn === h ? (state.sortAsc ? " ▲" : " ▼") : "";
      th.textContent = h + indicator;
      th.title = "Click to sort by " + h;
      th.addEventListener("click", () => {
        if (state.sortColumn === h) {
          state.sortAsc = !state.sortAsc;
        } else {
          state.sortColumn = h;
          state.sortAsc = true;
        }
        el.sortColumn.value = state.sortColumn;
        updateSortButtonLabel();
        saveFiltersToStorage();
        renderTable();
      });
      headRow.appendChild(th);
    });

    el.tableHead.innerHTML = "";
    el.tableHead.appendChild(headRow);

    // Table Body
    el.tableBody.innerHTML = "";

    if (indices.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan =
        state.headers.length + (state.photoColumns.length > 0 ? 4 : 3);
      td.textContent = "No matching proposals found for the active filters.";
      td.style.textAlign = "center";
      td.style.padding = "28px";
      tr.appendChild(td);
      el.tableBody.appendChild(tr);
      return;
    }

    indices.forEach((rowIndex) => {
      const row = state.rows[rowIndex];
      const gender = state.rowsGender[rowIndex] || "Unknown";
      const tr = document.createElement("tr");

      // Multi-select checkbox cell
      const tdCheck = document.createElement("td");
      tdCheck.className = "col-select";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = state.selectedRows.has(rowIndex);
      cb.ariaLabel = `Select record ${rowIndex + 1}`;
      cb.addEventListener("change", () => {
        if (cb.checked) state.selectedRows.add(rowIndex);
        else state.selectedRows.delete(rowIndex);
        updateSelectedPrintButton();
      });
      tdCheck.appendChild(cb);
      tr.appendChild(tdCheck);

      // Actions cell (View + Print)
      const tdActions = document.createElement("td");
      const actionsDiv = document.createElement("div");
      actionsDiv.className = "row-actions";

      const btnView = document.createElement("button");
      btnView.type = "button";
      btnView.className = "btn btn-outline btn-sm";
      btnView.textContent = "View";
      btnView.addEventListener("click", () => openViewModal(rowIndex));

      const btnPrint = document.createElement("a");
      btnPrint.className = "btn btn-primary btn-sm";
      btnPrint.href = getSinglePrintUrl(rowIndex);
      btnPrint.textContent = "Print";

      actionsDiv.appendChild(btnView);
      actionsDiv.appendChild(btnPrint);
      tdActions.appendChild(actionsDiv);
      tr.appendChild(tdActions);

      // Gender badge cell
      const tdGender = document.createElement("td");
      tdGender.appendChild(createGenderBadge(gender));
      tr.appendChild(tdGender);

      // Photo Thumbnail cell (if photo column exists)
      if (state.photoColumns.length > 0) {
        const tdPhoto = document.createElement("td");
        const activePhoto = pickRowPhoto(rowIndex);
        const imgSrc = activePhoto ? activePhoto.thumbnail_url : "";

        if (imgSrc) {
          const img = document.createElement("img");
          img.className = "table-thumb";
          img.src = imgSrc;
          img.alt = "Photo";
          img.loading = "lazy";
          img.onerror = function () {
            tdPhoto.innerHTML = '<span class="photo-badge-muted">No preview</span>';
          };
          tdPhoto.appendChild(img);
        } else {
          tdPhoto.innerHTML = '<span class="photo-badge-muted">—</span>';
        }
        tr.appendChild(tdPhoto);
      }

      // Data cells
      state.headers.forEach((h) => {
        const td = document.createElement("td");
        const val = row[h] || "";
        td.textContent = val;
        td.title = val;
        tr.appendChild(td);
      });

      el.tableBody.appendChild(tr);
    });
  }

  function updateSortButtonLabel() {
    el.btnSortDir.textContent = state.sortAsc ? "↑ Asc" : "↓ Desc";
  }

  // -------------------------------------------------------------------------
  // View Details Modal (Gender-Aware, No Blank/Other-Side Fields)
  // -------------------------------------------------------------------------

  function openViewModal(rowIndex) {
    const row = state.rows[rowIndex];
    const gender = state.rowsGender[rowIndex] || "Unknown";
    if (!row) return;

    el.modalTitle.textContent = `Proposal #${rowIndex + 1}`;
    el.modalGenderBadge.className = `gender-badge gender-${gender.toLowerCase()}`;
    el.modalGenderBadge.textContent = gender;
    el.btnModalPrint.href = getSinglePrintUrl(rowIndex);

    // Render single relevant photo card
    el.modalPhotos.innerHTML = "";
    const picked = pickRowPhoto(rowIndex) || {
      label: "Photo",
      thumbnail_url: "",
      column: "",
    };

    const card = document.createElement("div");
    card.className = "modal-photo-card";

    const label = document.createElement("div");
    label.className = "modal-photo-label";
    label.textContent =
      gender === "Male" ? "Groom Photo" : gender === "Female" ? "Bride Photo" : "Photo";
    card.appendChild(label);

    const frame = document.createElement("div");
    frame.className = "modal-photo-frame";

    const manualSrc = getManualPhoto(rowIndex, 0);
    const activeSrc = manualSrc || picked.thumbnail_url;

    const showPlaceholder = () => {
      frame.innerHTML = "<span>Photo unavailable<br>(not shared or empty)</span>";
    };

    if (activeSrc) {
      const img = document.createElement("img");
      img.src = activeSrc;
      img.alt = label.textContent;
      img.onerror = showPlaceholder;
      frame.appendChild(img);
    } else {
      showPlaceholder();
    }
    card.appendChild(frame);

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.className = "hidden";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "btn btn-outline btn-sm";
    uploadBtn.textContent = "Upload photo manually";
    uploadBtn.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        setManualPhoto(rowIndex, 0, dataUrl);
        frame.innerHTML = "";
        const img = document.createElement("img");
        img.src = dataUrl;
        img.alt = "Uploaded photo";
        frame.appendChild(img);
        renderTable();
      };
      reader.readAsDataURL(file);
    });

    card.appendChild(fileInput);
    card.appendChild(uploadBtn);
    el.modalPhotos.appendChild(card);

    // Render only filled, same-gender/shared fields (hide empty & other-gender fields)
    const photoColSet = new Set(state.photoColumns.map((p) => p.column));
    el.modalFieldsBody.innerHTML = "";
    let shownFields = 0;

    state.headers.forEach((h) => {
      if (photoColSet.has(h) || (state.genderCol && h === state.genderCol)) return;
      const val = String(row[h] || "").trim();
      if (!val) return;
      const colGender = state.colGenders[h] || "shared";
      if (gender === "Male" && colGender === "female") return;
      if (gender === "Female" && colGender === "male") return;

      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = stripDuplicateSuffix(h);
      const td = document.createElement("td");
      td.textContent = val;
      td.setAttribute("dir", "auto");
      tr.appendChild(th);
      tr.appendChild(td);
      el.modalFieldsBody.appendChild(tr);
      shownFields += 1;
    });

    if (shownFields === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 2;
      td.textContent = "No filled details found in this record.";
      tr.appendChild(td);
      el.modalFieldsBody.appendChild(tr);
    }

    el.viewModal.classList.remove("hidden");
  }

  function closeViewModal() {
    el.viewModal.classList.add("hidden");
  }

  // -------------------------------------------------------------------------
  // Event Listeners
  // -------------------------------------------------------------------------

  el.btnRefresh.addEventListener("click", () => refreshFromSheet());
  el.btnEmptyFetch.addEventListener("click", () => refreshFromSheet());

  el.btnToggleSettings.addEventListener("click", () => {
    el.settingsPanel.classList.toggle("hidden");
  });

  el.btnCloseSettings.addEventListener("click", () => {
    el.settingsPanel.classList.add("hidden");
  });

  el.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    saveSettings(false);
  });

  el.btnSaveAndFetch.addEventListener("click", () => {
    saveSettings(true);
  });

  el.inputLogoFile.addEventListener("change", () => {
    const file = el.inputLogoFile.files && el.inputLogoFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingLogoData = String(reader.result || "");
      el.logoPreviewImg.src = state.pendingLogoData;
      el.logoPreviewWrap.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  });

  el.btnRemoveLogo.addEventListener("click", () => {
    state.pendingLogoData = "";
    el.inputLogoFile.value = "";
    el.logoPreviewImg.removeAttribute("src");
    el.logoPreviewWrap.classList.add("hidden");
  });

  el.genderTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.genderTab = btn.dataset.gender || "all";
      syncGenderTabButtons();
      saveFiltersToStorage();
      renderTable();
    });
  });

  el.btnClearFilters.addEventListener("click", clearAllFilters);

  el.btnToggleFilters.addEventListener("click", () => {
    const isOpen = el.recordsLayout.classList.toggle("filters-open");
    el.btnToggleFilters.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  el.btnPrintSelected.addEventListener("click", () => {
    if (state.selectedRows.size === 0) return;
    const ids = Array.from(state.selectedRows).sort((a, b) => a - b);
    window.location.href = getBatchPrintUrl(ids);
  });

  el.searchInput.addEventListener("input", () => {
    state.searchQuery = el.searchInput.value;
    saveFiltersToStorage();
    renderTable();
  });

  el.sortColumn.addEventListener("change", () => {
    state.sortColumn = el.sortColumn.value;
    saveFiltersToStorage();
    renderTable();
  });

  el.btnSortDir.addEventListener("click", () => {
    state.sortAsc = !state.sortAsc;
    updateSortButtonLabel();
    saveFiltersToStorage();
    renderTable();
  });

  el.btnCloseModal.addEventListener("click", closeViewModal);
  el.btnModalCloseFooter.addEventListener("click", closeViewModal);
  el.viewModal.addEventListener("click", (e) => {
    if (e.target === el.viewModal) closeViewModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.viewModal.classList.contains("hidden")) {
      closeViewModal();
    }
  });

  // Boot
  loadInitialData();
})();
