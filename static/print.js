/**
 * Marriage Proposal Form Printer - Print Preview & Options Logic
 * Shared by Flask server-rendered print.html and static Vercel/Netlify print.html.
 */
(function () {
  "use strict";

  window.initProposalPrintPage = function initProposalPrintPage(options) {
    const initialDefaults = (options && options.initialDefaults) || {};
    const profilesData = (options && options.profilesData) || [];
    const onSaveDefaults =
      (options && options.onSaveDefaults) ||
      async function (payload) {
        const res = await fetch("/api/print-options", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        return { ok: res.ok, label: "Saved as default in config.json" };
      };

    const state = {
      printPhoto: initialDefaults.print_photo !== false,
      hideContact: Boolean(initialDefaults.hide_contact),
      hideIncome: Boolean(initialDefaults.hide_income),
      excludedSections: new Set(
        (initialDefaults.excluded_sections || []).map((s) => String(s).toLowerCase())
      ),
      excludedFields: new Set(
        (initialDefaults.excluded_fields || []).map((s) => String(s).toLowerCase())
      ),
    };

    const optPrintPhoto = document.getElementById("opt-print-photo");
    const optHideContact = document.getElementById("opt-hide-contact");
    const optHideIncome = document.getElementById("opt-hide-income");
    const sectionsTree = document.getElementById("options-sections-tree");
    const saveStatusEl = document.getElementById("options-save-status");
    const fitStatusEl = document.getElementById("fit-status-pill");
    const optionsPanel = document.getElementById("print-options-panel");
    const btnToggleOptions = document.getElementById("btn-toggle-options");
    const btnResetOpts = document.getElementById("btn-reset-print-opts");
    const heightProbe = document.getElementById("a4-height-probe");

    if (!optPrintPhoto || !sectionsTree) return;

    // -----------------------------------------------------------------
    // Photo Fallback & Manual Upload per Profile
    // -----------------------------------------------------------------
    function applyImage(rowId, src) {
      const img = document.getElementById("photo-img-" + rowId + "-0");
      const placeholder = document.getElementById("photo-placeholder-" + rowId + "-0");
      if (!img || !placeholder) return;
      img.src = src;
      img.classList.remove("hidden");
      placeholder.classList.add("hidden");
    }

    function showPlaceholder(rowId) {
      const img = document.getElementById("photo-img-" + rowId + "-0");
      const placeholder = document.getElementById("photo-placeholder-" + rowId + "-0");
      if (!img || !placeholder) return;
      img.classList.add("hidden");
      placeholder.classList.remove("hidden");
      placeholder.innerHTML = "Photo unavailable<br>(Upload)";
    }

    document.querySelectorAll(".cert-photo-slot").forEach((slotEl) => {
      const rowId = slotEl.getAttribute("data-row-id");
      const img = document.getElementById("photo-img-" + rowId + "-0");

      try {
        const savedManual = sessionStorage.getItem("nikah_manual_photo_" + rowId + "_0");
        if (savedManual) applyImage(rowId, savedManual);
      } catch (_) {}

      if (img) {
        img.addEventListener("error", () => showPlaceholder(rowId));
      }
    });

    document.querySelectorAll(".cert-upload-btn").forEach((btn) => {
      const rowId = btn.getAttribute("data-row-id");
      const fileInput = document.getElementById("manual-photo-input-" + rowId + "-0");
      if (!fileInput) return;

      btn.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          applyImage(rowId, dataUrl);
          try {
            sessionStorage.setItem("nikah_manual_photo_" + rowId + "_0", dataUrl);
          } catch (_) {}
        };
        reader.readAsDataURL(file);
      });
    });

    // -----------------------------------------------------------------
    // Build Sections & Fields Checkboxes in Print Options Panel
    // -----------------------------------------------------------------
    function collectSectionTree() {
      const map = new Map();
      profilesData.forEach((profile) => {
        (profile.sections || []).forEach((sec) => {
          if (!map.has(sec.key)) {
            map.set(sec.key, { title: sec.title, key: sec.key, fields: new Map() });
          }
          const secObj = map.get(sec.key);
          (sec.fields || []).forEach((f) => {
            if (!secObj.fields.has(f.key)) {
              secObj.fields.set(f.key, {
                key: f.key,
                label: f.label,
                isContact: f.is_contact,
                isIncome: f.is_income,
              });
            }
          });
        });
      });
      return Array.from(map.values());
    }

    const sectionTreeData = collectSectionTree();

    function renderOptionsUI() {
      optPrintPhoto.checked = state.printPhoto;
      optHideContact.checked = state.hideContact;
      optHideIncome.checked = state.hideIncome;

      sectionsTree.innerHTML = "";
      sectionTreeData.forEach((sec) => {
        const secGroup = document.createElement("div");
        secGroup.className = "option-section-group";

        const secHeader = document.createElement("label");
        secHeader.className = "option-section-header";

        const secCb = document.createElement("input");
        secCb.type = "checkbox";
        secCb.dataset.sectionKey = sec.key;

        const fieldsArr = Array.from(sec.fields.values());
        const checkedFieldsCount = fieldsArr.filter(
          (f) => !state.excludedSections.has(sec.key) && !state.excludedFields.has(f.key)
        ).length;

        secCb.checked = !state.excludedSections.has(sec.key) && checkedFieldsCount > 0;
        secCb.indeterminate =
          !state.excludedSections.has(sec.key) &&
          checkedFieldsCount > 0 &&
          checkedFieldsCount < fieldsArr.length;

        secCb.addEventListener("change", () => {
          if (secCb.checked) {
            state.excludedSections.delete(sec.key);
            fieldsArr.forEach((f) => state.excludedFields.delete(f.key));
          } else {
            state.excludedSections.add(sec.key);
          }
          renderOptionsUI();
          applyOptionsToPreview();
          scheduleSaveDefaults();
        });

        const secTitleSpan = document.createElement("span");
        secTitleSpan.textContent = sec.title;
        secHeader.appendChild(secCb);
        secHeader.appendChild(secTitleSpan);
        secGroup.appendChild(secHeader);

        const fieldsList = document.createElement("div");
        fieldsList.className = "option-fields-list";

        fieldsArr.forEach((f) => {
          const fRow = document.createElement("label");
          fRow.className = "option-field-item";

          const fCb = document.createElement("input");
          fCb.type = "checkbox";
          const isEnabled =
            !state.excludedSections.has(sec.key) && !state.excludedFields.has(f.key);
          fCb.checked = isEnabled;

          const overriddenByPrivacy =
            (state.hideContact && f.isContact) || (state.hideIncome && f.isIncome);
          if (overriddenByPrivacy) {
            fRow.classList.add("option-muted");
          }

          fCb.addEventListener("change", () => {
            if (fCb.checked) {
              state.excludedSections.delete(sec.key);
              state.excludedFields.delete(f.key);
            } else {
              state.excludedFields.add(f.key);
            }
            renderOptionsUI();
            applyOptionsToPreview();
            scheduleSaveDefaults();
          });

          const fLabel = document.createElement("span");
          fLabel.textContent = f.label;
          fRow.appendChild(fCb);
          fRow.appendChild(fLabel);
          fieldsList.appendChild(fRow);
        });

        secGroup.appendChild(fieldsList);
        sectionsTree.appendChild(secGroup);
      });
    }

    // -----------------------------------------------------------------
    // Live Preview Update & A4 Auto-Scale (10.5pt -> 10pt -> 9.5pt -> 9pt)
    // -----------------------------------------------------------------
    function applyOptionsToPreview() {
      document.querySelectorAll(".a4-proposal").forEach((sheet) => {
        const photoWrap = sheet.querySelector("[data-photo-wrapper]");
        if (photoWrap) {
          photoWrap.classList.toggle("hidden", !state.printPhoto);
        }

        sheet.querySelectorAll(".proposal-section").forEach((secEl) => {
          const secKey = secEl.getAttribute("data-section-key");
          const secExcluded = state.excludedSections.has(secKey);
          let visibleCount = 0;

          secEl.querySelectorAll(".proposal-field").forEach((fieldEl) => {
            const fieldKey = fieldEl.getAttribute("data-field-key");
            const isContact = fieldEl.getAttribute("data-is-contact") === "true";
            const isIncome = fieldEl.getAttribute("data-is-income") === "true";

            const hidden =
              secExcluded ||
              state.excludedFields.has(fieldKey) ||
              (state.hideContact && isContact) ||
              (state.hideIncome && isIncome);

            fieldEl.classList.toggle("hidden", hidden);
            if (!hidden) visibleCount += 1;
          });

          secEl.classList.toggle("hidden", visibleCount === 0);
        });
      });

      autoScaleAllPages();
    }

    function autoScaleAllPages() {
      const maxInnerHeight = heightProbe ? heightProbe.clientHeight : 1050;
      const fontSteps = ["10.5pt", "10pt", "9.5pt", "9pt"];
      const summaryParts = [];

      document.querySelectorAll(".a4-proposal").forEach((sheet, idx) => {
        const outer = sheet.querySelector(".cert-outer-border");
        if (!outer) return;

        sheet.classList.remove("density-compact", "density-tight", "multi-page-flow");
        sheet.classList.add("measuring-natural");
        sheet.style.setProperty("--proposal-font-size", fontSteps[0]);

        let fitted = false;
        let chosenStep = fontSteps[0];

        for (let i = 0; i < fontSteps.length; i += 1) {
          sheet.style.setProperty("--proposal-font-size", fontSteps[i]);
          if (i >= 2) sheet.classList.add("density-compact");
          if (outer.scrollHeight <= maxInnerHeight) {
            fitted = true;
            chosenStep = fontSteps[i];
            break;
          }
        }

        if (!fitted) {
          sheet.style.setProperty("--proposal-font-size", "9pt");
          sheet.classList.add("density-compact", "density-tight");
          if (outer.scrollHeight <= maxInnerHeight) {
            fitted = true;
            chosenStep = "9pt compact";
          } else {
            sheet.classList.add("multi-page-flow");
            chosenStep = "Multi-page (9pt)";
          }
        }

        sheet.classList.remove("measuring-natural");
        if (idx === 0) summaryParts.push(fitted ? `1 A4 page (${chosenStep})` : chosenStep);
      });

      if (fitStatusEl) {
        fitStatusEl.textContent = "Fit: " + (summaryParts[0] || "1 A4 page");
      }
    }

    // -----------------------------------------------------------------
    // Persist Options
    // -----------------------------------------------------------------
    let saveTimer = null;
    function scheduleSaveDefaults() {
      if (saveStatusEl) saveStatusEl.textContent = "Saving defaults...";
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        try {
          const result = await onSaveDefaults({
            print_photo: state.printPhoto,
            hide_contact: state.hideContact,
            hide_income: state.hideIncome,
            excluded_sections: Array.from(state.excludedSections),
            excluded_fields: Array.from(state.excludedFields),
          });
          if (result && result.ok && saveStatusEl) {
            saveStatusEl.textContent = result.label || "Defaults saved";
          }
        } catch (_) {
          if (saveStatusEl) saveStatusEl.textContent = "Offline (applied to preview)";
        }
      }, 250);
    }

    optPrintPhoto.addEventListener("change", () => {
      state.printPhoto = optPrintPhoto.checked;
      applyOptionsToPreview();
      scheduleSaveDefaults();
    });

    optHideContact.addEventListener("change", () => {
      state.hideContact = optHideContact.checked;
      renderOptionsUI();
      applyOptionsToPreview();
      scheduleSaveDefaults();
    });

    optHideIncome.addEventListener("change", () => {
      state.hideIncome = optHideIncome.checked;
      renderOptionsUI();
      applyOptionsToPreview();
      scheduleSaveDefaults();
    });

    if (btnResetOpts) {
      btnResetOpts.addEventListener("click", () => {
        state.printPhoto = true;
        state.hideContact = false;
        state.hideIncome = false;
        state.excludedSections.clear();
        state.excludedFields.clear();
        renderOptionsUI();
        applyOptionsToPreview();
        scheduleSaveDefaults();
      });
    }

    if (btnToggleOptions && optionsPanel) {
      btnToggleOptions.addEventListener("click", () => {
        optionsPanel.classList.toggle("hidden");
        autoScaleAllPages();
      });
    }

    window.addEventListener("resize", autoScaleAllPages);
    window.addEventListener("beforeprint", autoScaleAllPages);
    window.addEventListener("load", autoScaleAllPages);

    renderOptionsUI();
    applyOptionsToPreview();
  };
})();
