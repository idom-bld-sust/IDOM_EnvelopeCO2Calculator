(function () {
  const { t } = window.i18n;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $all = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const CONVERSION_SETTINGS_KEY = "facade-co2-conversion-settings";
  const MATERIAL_CHANGES_KEY = "facade-co2-material-changes";
  const CATEGORY_PALETTE_KEY = "facade-co2-category-palette";
  const CALCULATOR_DRAFT_KEY = "facade-co2-calculator-draft";
  let categoryPalette = {};
  let savedCalculatorDraft = null;
  let calculatorDraftReadable = true;
  let calculatorDraftSaveFailed = false;
  const VISITED_KEY = "facade-co2-visited";
  const dataText = (value) => window.i18n.data ? window.i18n.data(value) : String(value ?? "");
  const CATALOGUE_RETENTION_MS = 10 * 24 * 60 * 60 * 1000;
  const storedCatalogue = JSON.parse(localStorage.getItem("facade-co2-catalogue") || "[]");

  const state = {
    materials: [],
    materialClasses: {},
    calculatorMaterialClass: "",
    transportFactors: [],
    reinforcedConcreteAssumptions: { steelSharePercent: 1.5, steelGwpPerKg: 0.62 },
    rows: [],
    nextRowId: 1,
    functionalUnitLabel: "m²",
    functionalUnitArea: 1,
    facadeShares: { Opaque: 100, Transparent: 0, Shading: 0 },
    shading: { type: "continuous", depthMode:"real", depth: null, spacing: null, orientation: "horizontal" },
    totalFacadeArea: 1,
    activeTab: localStorage.getItem(VISITED_KEY) ? "calculator" : "assumptions",
    databaseFilters: { search: "", layer: "", category: "", materialType: "", country: "", sort: "source" },
    calculatorNotice: "",
    fireModalOpen: false,
    priceModalOpen: false,
    biogenicModalOpen: false,
    carbonAlertRowId: null,
    epdModalOpen: false,
    epdRowId: null,
    warningsModalOpen: false,
    warningSection: "general",
    functionalUnitError: "",
    facadeShareError: "",
    editingMaterialIndex: null, // null = not editing, -1 = new, >=0 = index
    rootDirHandle: null,
    flashRowId: null,
    convModalRowId: null,
    assumptionModalIndex: null,
    infoModalIndex: null,
    materialModalOpen: false,
    catalogueModalOpen: false,
    catalogueSaveAs: false,
    slatsModalOpen: false,
    catalogueEditingId: null,
    solutionTitle: "",
    solutionCatalogueId: null,
    cataloguePreview: null,
    cataloguePreviewView: null,
    catalogueFamily: "",
    catalogueManualFolder: "",
    catalogueFolderModalOpen: false,
    catalogueFolderEditing: null,
    guideTopic: null,
    catalogueDraggingId: null,
    catalogueFolders: JSON.parse(localStorage.getItem("facade-co2-catalogue-folders") || "[]"),
    catalogueSort: "name-asc",
    comparisonIds: [],
    comparisonReference: null,
    comparisonMetric: "fossil",
    comparisonMode: "values",
    catalogue: storedCatalogue.filter((item) => item.deletedAt == null),
    catalogueTrash: storedCatalogue.filter((item) => Number.isFinite(item.deletedAt) &&
      item.deletedAt + CATALOGUE_RETENTION_MS > Date.now() && item.source !== "excel"),
  };

  function saveCatalogue(entries = state.catalogue, trash = state.catalogueTrash) {
    const retained = trash.filter((item) => item.deletedAt + CATALOGUE_RETENTION_MS > Date.now());
    try {
      localStorage.setItem("facade-co2-catalogue", JSON.stringify([...entries, ...retained]));
      state.catalogue = entries;
      state.catalogueTrash = retained;
      return true;
    } catch (error) {
      console.error("Could not save catalogue", error);
      alert(`${t("catalogueSaveError")}: ${error.message}`);
      return false;
    }
  }

  function deleteCatalogue(id) {
    const item = state.catalogue.find((entry) => entry.id === id);
    if (!item || item.source === "excel" || item.locked) {
      alert(t("catalogueProtected"));
      return false;
    }
    if (!saveCatalogue(state.catalogue.filter((entry) => entry.id !== id),
      [...state.catalogueTrash, { ...item, deletedAt: Date.now() }])) return false;
    state.comparisonIds = state.comparisonIds.filter((entry) => entry !== id);
    if (state.comparisonReference === id) state.comparisonReference = null;
    return true;
  }

  function restoreCatalogue(id) {
    const item = state.catalogueTrash.find((entry) => entry.id === id);
    if (!item || item.deletedAt + CATALOGUE_RETENTION_MS <= Date.now() ||
        state.catalogue.some((entry) => entry.id === id)) {
      alert(t("catalogueRestoreError"));
      return false;
    }
    const { deletedAt, ...restored } = item;
    return saveCatalogue([...state.catalogue, restored], state.catalogueTrash.filter((entry) => entry !== item));
  }

  function validateCatalogue(entries) {
    if (!Array.isArray(entries) || entries.some((item) =>
      !item || !Number.isFinite(item.id) || typeof item.title !== "string" ||
      ("folder" in item && typeof item.folder !== "string") || !validShadingSettings(item.shading) ||
      ("rows" in item && (!Array.isArray(item.rows) || item.rows.some((row) =>
        !row || typeof row !== "object" || Array.isArray(row) ||
        !validHolesPercent(row.holesPercent))))) ||
      new Set(entries.map((item) => item.id)).size !== entries.length) {
      throw new Error(t("catalogueInvalid"));
    }
  }

  function mergeBundledCatalogue(entries) {
    const currentIds = new Set(entries.map((entry) => entry.id));
    const catalogue = state.catalogue.filter((item) => item.source !== "excel" || currentIds.has(item.id));
    for (const entry of entries) {
      const index = catalogue.findIndex((item) => item.id === entry.id);
      const preset = { ...entry, locked: true, sortOrders: catalogue[index]?.sortOrders };
      if (index < 0) catalogue.push(preset);
      else catalogue[index] = preset;
    }
    saveCatalogue(catalogue);
  }

  async function loadBundledCatalogue() {
    try {
      const response = await fetch("./data/catalogue.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const entries = await response.json();
      validateCatalogue(entries);
      mergeBundledCatalogue(entries);
    } catch (error) {
      console.error("Could not load bundled catalogue", error);
      alert(`${t("catalogueLoadError")}: ${error.message}`);
    }
  }

  function facadeAreaForType(layer, totalFacadeArea = state.totalFacadeArea, shares = state.facadeShares, shading = state.shading) {
    return layer === "Shading" && shading?.type === "slats"
      ? totalFacadeArea : totalFacadeArea * (shares[layer] || 0) / 100;
  }

  function facadeShareTotal() {
    return (state.facadeShares.Opaque || 0) + (state.facadeShares.Transparent || 0);
  }

  function facadeTypesForRows(rows) {
    return FACADE_TYPE_ORDER.filter((layer) => rows.some((row) => row.layer === layer));
  }

  function validFacadeShares(shares, rows) {
    if (!shares || !FACADE_TYPE_ORDER.every((layer) =>
      Number.isFinite(shares[layer]) && shares[layer] >= 0 && shares[layer] <= 100)) return false;
    const total = shares.Opaque + shares.Transparent;
    return Math.abs(total - 100) <= 0.1 ||
      total === 0 && !rows.some((row) => row.layer === "Opaque" || row.layer === "Transparent");
  }

  function facadeSharesForRows(rows, shares, previousTypes) {
    const types = facadeTypesForRows(rows);
    const next = { ...shares };
    for (const layer of FACADE_TYPE_ORDER) if (!types.includes(layer)) next[layer] = 0;
    if (types.includes("Opaque") && !types.includes("Transparent")) next.Opaque = 100;
    if (types.includes("Transparent") && !types.includes("Opaque")) next.Transparent = 100;
    if (types.includes("Opaque") && types.includes("Transparent") && previousTypes &&
        (!previousTypes.includes("Opaque") || !previousTypes.includes("Transparent"))) {
      next.Opaque = 50;
      next.Transparent = 50;
    }
    return next;
  }

  const CONTINUOUS_SHADING_COVERAGE = 100;
  const CONTINUOUS_SHADING_HOLES = 20;

  function syncFacadeShares(previousTypes) {
    state.facadeShares = facadeSharesForRows(state.rows, state.facadeShares, previousTypes);
    if (previousTypes && !previousTypes.includes("Shading") && state.shading.type === "continuous" &&
        facadeTypesForRows(state.rows).includes("Shading")) state.facadeShares.Shading = CONTINUOUS_SHADING_COVERAGE;
    state.facadeShareError = "";
  }

  function setFacadeShare(layer, value) {
    const types = facadeTypesForRows(state.rows);
    if (!types.includes(layer) || !Number.isFinite(value) || value < 0 || value > 100) return false;
    if (layer === "Shading") state.facadeShares.Shading = value;
    else {
      const other = layer === "Opaque" ? "Transparent" : "Opaque";
      state.facadeShares[layer] = types.includes(other) ? value : 100;
      state.facadeShares[other] = types.includes(other) ? 100 - value : 0;
    }
    return true;
  }

  function storedConversionSettings(row) {
    if (!row.material) return {};
    try {
      const settings = JSON.parse(localStorage.getItem(CONVERSION_SETTINGS_KEY) || "{}");
      return settings[conversionSettingsKey(row)] || (!row.oneClickMaterial && settings[`${row.country}|||${row.material}`]) || {};
    } catch {
      return {};
    }
  }

  function restoreConversionSettings(row) {
    const saved = storedConversionSettings(row);
    row.conversionInputs = saved.conversionInputs || {};
    row.reinforcedConcreteInputs = saved.reinforcedConcreteInputs || {};
    row.thickness = saved.thickness ?? row.thickness;
    row.shadingReferenceThickness = saved.shadingReferenceThickness ?? row.shadingReferenceThickness;
    row.gwpPerDeclaredUnitOverride = null;
    row.reinforcedConcreteApplied = null;
  }

  function conversionSettingsKey(row) {
    const identity = [row.layer, row.category, row.materialType, row.material, row.country];
    if (row.oneClickMaterial) identity.push(row.oneClickMaterial);
    return JSON.stringify(identity);
  }

  function saveConversionSettings(row) {
    if (!row.material) return;
    let settings;
    try {
      settings = JSON.parse(localStorage.getItem(CONVERSION_SETTINGS_KEY) || "{}");
    } catch {
      settings = {};
    }
    settings[conversionSettingsKey(row)] = {
      conversionInputs: row.conversionInputs,
      reinforcedConcreteInputs: row.reinforcedConcreteInputs,
      thickness: row.thickness,
      shadingReferenceThickness: row.shadingReferenceThickness,
    };
    localStorage.setItem(CONVERSION_SETTINGS_KEY, JSON.stringify(settings));
  }

  // ---------- Image helpers ----------
  function compressImage(file, maxWidth = 1400, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Compression failed")), "image/jpeg", quality);
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  async function processAndStoreImage(file) {
    const blob = await compressImage(file);
    const safeName = file.name.replace(/[^a-z0-9._-]/gi, "-").replace(/\.[^.]+$/, "");
    const filename = `${Date.now()}-${safeName}.jpg`;
    const relativePath = `data/catalogue-images/${filename}`;
    // Ask for project root folder once per session
    if (!state.rootDirHandle && "showDirectoryPicker" in window) {
      try {
        state.rootDirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
      } catch (err) {
        if (err && err.name !== "AbortError") console.error(err);
      }
    }
    if (state.rootDirHandle) {
      try {
        const perm = await state.rootDirHandle.queryPermission({ mode: "readwrite" });
        if (perm !== "granted") await state.rootDirHandle.requestPermission({ mode: "readwrite" });
        const dataDir = await state.rootDirHandle.getDirectoryHandle("data", { create: true });
        const imagesDir = await dataDir.getDirectoryHandle("catalogue-images", { create: true });
        const fh = await imagesDir.getFileHandle(filename, { create: true });
        const writable = await fh.createWritable();
        await writable.write(blob);
        await writable.close();
        return relativePath;
      } catch (err) {
        console.error("Could not save image to repo folder", err);
      }
    }
    // Fallback: base64
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  }

  function fmt(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return "-";
    return Number(n).toLocaleString(window.i18n.getLang() === "es" ? "es-ES" : "en-GB", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  function precise(n) {
    return Number.isFinite(n) ? n.toLocaleString(window.i18n.getLang() === "es" ? "es-ES" : "en-GB", {
      minimumFractionDigits: 3, maximumFractionDigits: 3,
    }) : "-";
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  // Layer drives the Category -> Material type -> Material cascade and shares.
  const FACADE_TYPE_ORDER = ["Opaque", "Transparent", "Shading"];
  const FACADE_TYPE_LABELS = {
    Opaque: { en: "Opaque", es: "Opaco" },
    Transparent: { en: "Transparent", es: "Transparente" },
    Shading: { en: "Shading", es: "Sombreamiento" },
  };

  function facadeTypeLabel(layer) {
    const lang = window.i18n.getLang();
    return (FACADE_TYPE_LABELS[layer] && FACADE_TYPE_LABELS[layer][lang]) || layer || "-";
  }

  function uniqueLayers() {
    const present = new Set(state.materials.map((m) => m.layer));
    const ordered = FACADE_TYPE_ORDER.filter((l) => present.has(l));
    const extra = Array.from(present).filter((l) => l && !FACADE_TYPE_ORDER.includes(l)).sort();
    return [...ordered, ...extra];
  }

  function categoriesForLayer(layer) {
    return Array.from(new Set(state.materials.filter((m) => m.layer === layer).map((m) => m.category))).sort();
  }

  function materialTypesForCategory(layer, category) {
    return Array.from(new Set(state.materials.filter((m) => m.layer === layer && m.category === category)
      .map((m) => m.materialType).filter(Boolean))).sort();
  }

  function materialsForSelection(row) {
    return state.materials.filter((m) => m.layer === row.layer && m.category === row.category &&
      m.materialType === row.materialType);
  }

  const MATERIAL_CLASSES = {
    conventional: "materialClassConventional",
    lowerCarbon: "materialClassLowerCarbon",
    bioBased: "materialClassBioBased",
  };
  const MATERIAL_BRICKS = '<img src="assets/material-bricks.svg?v=2" alt="" width="24" height="18" />';
  const SELECTED_CLASS_OPTION = "<button><selectedcontent></selectedcontent></button>";

  function materialClass(material) {
    const name = material.material;
    return Object.hasOwn(state.materialClasses, name) ? state.materialClasses[name] : "";
  }

  function materialClassIcon(classification, labelled = false) {
    const label = MATERIAL_CLASSES[classification];
    if (!label) return "";
    const name = escapeHtml(t(label));
    const icon = classification === "bioBased" ? "🍃" : MATERIAL_BRICKS;
    const arrow = classification === "lowerCarbon" ? '<span class="material-class-arrow" aria-hidden="true"></span>' : "";
    return `<span class="material-class-icon"${labelled ? ` title="${name}" role="img" aria-label="${name}"` : ' aria-hidden="true"'}>${icon}${arrow}</span> `;
  }

  function calculatorMaterialOptions(materials, selected) {
    return materials.filter((material) => !state.calculatorMaterialClass ||
      material === selected || materialClass(material) === state.calculatorMaterialClass);
  }

  function materialClassFilter(id, selected, database = false) {
    return `<label class="material-class-filter">${t("materialClassLabel")}
      <select class="material-class-select" id="${id}"${database ? ' data-db-filter="materialClass"' : ""}>
        ${SELECTED_CLASS_OPTION}
        <option value="">${t("dbAll")}</option>
        ${Object.entries(MATERIAL_CLASSES).map(([key, label]) =>
          `<option value="${key}"${selected === key ? " selected" : ""}>${materialClassIcon(key)}${t(label)}</option>`).join("")}
      </select></label>`;
  }

  // assumptionNote is either a plain string (user-entered, single language,
  // same convention as manufacturer/materialDetails) or a bilingual
  // {en, es} object (the curated notes transcribed from the original
  // Assumptions sheet).
  function assumptionText(m) {
    if (!m || !m.assumptionNote) return "";
    if (typeof m.assumptionNote === "string") return m.assumptionNote;
    const lang = window.i18n.getLang();
    return m.assumptionNote[lang] || m.assumptionNote.en || "";
  }

  // If every existing material in the same category already documents the
  // same assumption, offer it as a starting point for a newly added material
  // of that category instead of making the user retype it.
  function suggestedAssumptionForCategory(category, skipIndex) {
    if (!category) return "";
    const notes = state.materials
      .filter((m, i) => i !== skipIndex && m.category && m.category.toLowerCase() === category.toLowerCase() && m.assumptionNote)
      .map((m) => assumptionText(m))
      .filter(Boolean);
    const unique = Array.from(new Set(notes));
    return unique.length === 1 ? unique[0] : "";
  }

  function newRow() {
    const layer = uniqueLayers()[0] || "";
    return {
      id: state.nextRowId++,
      layer,
      category: "",
      materialType: "",
      material: "",
      country: "",
      quantity: null,
      holesPercent: 0,
      thickness: null,
      conversionInputs: {},
      reinforcedConcreteInputs: {},
    };
  }

  // ---------- Derived row values ----------
  function setFunctionalUnitArea(area) {
    if (!Number.isFinite(area) || area <= 0) return false;
    const ratio = area / state.functionalUnitArea;
    const editableRows = state.rows.filter((row) =>
      window.calc.findMaterial(state.materials, row.material, row.country, row)?.unit !== "m2");
    if (!Number.isFinite(ratio) || editableRows.some((row) => row.quantity != null && !Number.isFinite(row.quantity * ratio))) return false;
    for (const row of editableRows) {
      if (row.quantity != null) row.quantity *= ratio;
    }
    state.functionalUnitArea = area;
    return true;
  }

  function validShadingSettings(shading) {
    const validDimensions = (s, inactive = false) => s && typeof s === "object" && !Array.isArray(s) &&
      ["depth","spacing"].every((key) => s[key] == null || Number.isFinite(s[key]) && s[key] > 0) &&
      (s.angle === undefined || inactive && s.angle === null || Number.isFinite(s.angle) &&
        (shading.depthMode === "real" ? Math.abs(s.angle) <= 90 : Math.abs(s.angle) < 90));
    return shading == null || typeof shading === "object" && !Array.isArray(shading) &&
      ["continuous", "slats"].includes(shading.type) &&
      (shading.depthMode === undefined || shading.depthMode === "real") &&
      (shading.orientation == null || ["horizontal", "vertical","both"].includes(shading.orientation)) &&
      (shading.orientation === "both" || validDimensions(shading)) &&
      ["horizontal","vertical"].every((direction) => shading[direction] === undefined && shading.orientation !== "both" ||
        validDimensions(shading[direction],shading.orientation !== "both"));
  }

  function validHolesPercent(value) {
    return value == null || Number.isFinite(value) && value >= 0 && value <= 100;
  }

  function isSlattedShading(material, shading = state.shading) {
    return shading?.type === "slats" && material?.layer === "Shading" && material.category === "Shading";
  }

  function isShadingMaterial(material) {
    return material?.layer === "Shading" && material.category === "Shading";
  }

  function hasThicknessScaling(material) {
    return isShadingMaterial(material) || material?.unit === "m2" && material.editableThickness === true;
  }

  function shadingReferenceThickness(row, material) {
    const reference = material?.defaultThickness;
    return Number.isFinite(reference) && reference > 0 ? reference
      : Number.isFinite(row.shadingReferenceThickness) && row.shadingReferenceThickness > 0 ? row.shadingReferenceThickness : null;
  }

  function shadingAreaRatio(shading = state.shading) {
    return window.calc.slatAreaRatio(shading);
  }

  function quantityForRow(row, material, functionalUnitArea, shading = state.shading) {
    if (isSlattedShading(material, shading)) {
      const ratio = shadingAreaRatio(shading);
      const unavailable = (error) => ({ quantity: null, automatic: true, error });
      if (ratio == null) return unavailable("shadingGeometryRequired");
      if (!(Number.isFinite(functionalUnitArea) && functionalUnitArea > 0)) return unavailable("quantityDefaultUnavailable");
      let perSquareMetre;
      if (material.unit === "m2") perSquareMetre = ratio;
      else if (material.unit === "m3" || material.unit === "kg") {
        const thickness = physicalThickness(row, material);
        if (!(Number.isFinite(thickness) && thickness > 0)) return unavailable("shadingMaterialDataMissing");
        if (material.unit === "m3") perSquareMetre = window.calc.conversions[1]({ thickness }) * ratio;
        else {
          const density = row.conversionInputs?.[3]?.density ?? material.density;
          if (!(Number.isFinite(density) && density > 0)) return unavailable("shadingMaterialDataMissing");
          perSquareMetre = window.calc.conversions[9]({
            kgPerM2Panel: window.calc.conversions[3]({ thickness, density }), panelAreaPerM2: ratio,
          });
        }
      } else return unavailable("shadingMaterialUnitUnsupported");
      const quantity = perSquareMetre * functionalUnitArea;
      return Number.isFinite(quantity) && quantity >= 0 ? { quantity, automatic: true, error: null }
        : unavailable("shadingGeometryRequired");
    }
    if (material?.unit === "m2") {
      const valid = Number.isFinite(functionalUnitArea) && functionalUnitArea > 0;
      return { quantity: valid ? functionalUnitArea : null, automatic: true,
        error: valid ? null : "quantityDefaultUnavailable" };
    }
    if (row.quantity != null) {
      return { quantity: Number.isFinite(row.quantity) && row.quantity >= 0 ? row.quantity : null,
        automatic: false, error: Number.isFinite(row.quantity) && row.quantity >= 0 ? null : "quantityInvalid" };
    }
    if (!material) return { quantity: null, automatic: false, error: null };
    const conversionIds = material.conversionNumbers || [];
    const definitions = CONVERSION_DEFS.filter((def) => conversionIds.includes(def.id) && def.workbook.unit === material.unit);
    let perSquareMetre = null;
    if (definitions.length === 1) {
      const values = conversionValuesForRow(definitions[0], row);
      if (validConversionValues(values)) {
        perSquareMetre = window.calc.conversions[definitions[0].id](values);
      }
    }
    const quantity = perSquareMetre == null || !Number.isFinite(functionalUnitArea) || functionalUnitArea <= 0
      ? null : perSquareMetre * functionalUnitArea;
    return { quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : null, automatic: true,
      error: Number.isFinite(quantity) && quantity >= 0 ? null : "quantityDefaultUnavailable" };
  }

  function currentMaterialSelection(row) {
    if (row.layer === "Shading" && row.category === "Shading" && row.materialType === "Textile" &&
        row.material === "Textile" && row.oneClickMaterial) {
      const matches = state.materials.filter((material) => ["S_SH_06", "S_SH_12"].includes(material.materialId) &&
        ["layer", "category", "materialType", "country", "oneClickMaterial"].every((key) => material[key] === row[key]));
      if (matches.length === 1) return { ...row, material: matches[0].material };
    }
    const renamedId = {
      "Glass fibre reinforced concrete (GFRC) panel": "O_EF_14",
      "Glass fibre reinforced concrete (GFRC) lattice": "S_SH_05",
      "Clay": "O_IF_01",
      "Gypsum mortar/render": "O_IF_03",
      "Plasterboard": "O_IF_05",
      "Lime": "O_IF_06",
    }[row.material];
    if (renamedId && !window.calc.findMaterial(state.materials, row.material, row.country, row)) {
      const renamed = state.materials.find((material) => material.materialId === renamedId &&
        ["layer", "category", "materialType", "country"].every((key) => material[key] === row[key]));
      if (renamed) return { ...row, material: renamed.material };
    }
    if (row.material === "Precast Concrete panel" && row.layer === "Opaque" &&
        row.category === "Exterior finish" && row.materialType === "Concrete" &&
        !window.calc.findMaterial(state.materials, row.material, row.country, row) &&
        window.calc.findMaterial(state.materials, row.material, row.country, { ...row, category: "Main layer" })) {
      return { ...row, category: "Main layer" };
    }
    return row;
  }

  function rowDerived(row, functionalUnitArea = state.functionalUnitArea, shading = state.shading) {
    row = currentMaterialSelection(row);
    const material = window.calc.findMaterial(state.materials, row.material, row.country, row);
    const appliedConcrete = row.gwpPerDeclaredUnitOverride != null && material && /reinforced/i.test(material.material) ? row.reinforcedConcreteApplied : null;
    const thickness = physicalThickness(row, material);
    const gwpPerDeclaredUnit = material ? row.gwpPerDeclaredUnitOverride ?? material.gwpPerDeclaredUnit : null;
    const quantityState = quantityForRow(row, material, functionalUnitArea, shading);
    const { quantity } = quantityState;
    const hasQuantity = quantity != null;
    const perforated = material?.layer === "Shading" && material.category === "Shading";
    const holes = row.holesPercent ?? 0;
    const holesValid = !perforated || validHolesPercent(holes);
    const solidFraction = perforated ? 1 - holes / 100 : 1;
    const thicknessScaled = hasThicknessScaling(material) && !["m3","kg"].includes(material.unit) && row.thickness != null;
    const reference = shadingReferenceThickness(row,material);
    const thicknessRatio = thicknessScaled ? reference > 0 && thickness > 0 ? thickness/reference : null : 1;
    const thicknessError = thicknessScaled && thicknessRatio == null ? "shadingThicknessReferenceRequired" : null;
    const gwpA1A3 = gwpPerDeclaredUnit != null && hasQuantity && holesValid && thicknessRatio != null
      ? gwpPerDeclaredUnit * quantity * solidFraction * thicknessRatio : null;
    const biogenicCarbon = Number.isFinite(material?.biogenicCarbon) && hasQuantity && holesValid && thicknessRatio != null
      ? material.biogenicCarbon * quantity * solidFraction * thicknessRatio : null;
    const massMaterial = appliedConcrete ? { ...material, density: appliedConcrete.density } : material;
    const baseMass = material && hasQuantity && holesValid ? window.calc.massPerFunctionalUnit(massMaterial, quantity, thickness) : null;
    const mass = baseMass == null || thicknessRatio == null ? null : baseMass * solidFraction *
      (thicknessScaled && material.unit !== "m2" ? thicknessRatio : 1);
    const gwpA4 = null;
    const total = gwpA1A3 || 0;
    return { material, thickness, ...quantityState, error: !holesValid ? "shadingHolesInvalid" : thicknessError || quantityState.error,
      materialFactor: holesValid && thicknessRatio != null ? solidFraction * thicknessRatio : null,
      gwpPerDeclaredUnit, gwpA1A3, biogenicCarbon, mass, gwpA4, total };
  }

  function priceForRow(row, derived = rowDerived(row)) {
    const { material } = derived;
    if (!material) return { cost: null, error: "priceMaterialMissing" };
    const price = window.calc.parsePrice(material.pricePerDeclaredUnit, material.unit);
    if (price.error) return { ...price, cost: null };
    if (derived.error || derived.materialFactor == null) return { ...price, cost: null, error: derived.error || "priceQuantityInvalid" };
    const massConversion = material.unit === "kg" && material.conversionNumbers?.includes(3)
      ? CONVERSION_DEFS.find((definition) => definition.id === 3) : null;
    const density = massConversion ? conversionValuesForRow(massConversion, row).density
      : row.conversionInputs?.[3]?.density ?? material.density;
    const quantity = window.calc.priceQuantity(material, derived.quantity, price.unit, density);
    if (quantity == null) return { ...price, cost: null, error: "priceConversionMissing" };
    const cost = price.value * quantity * derived.materialFactor;
    return { ...price, cost: Number.isFinite(cost) && cost >= 0 ? cost : null,
      error: Number.isFinite(cost) && cost >= 0 ? null : "priceQuantityInvalid" };
  }

  function priceTotals() {
    const valid = Number.isFinite(state.functionalUnitArea) && state.functionalUnitArea > 0 &&
      Number.isFinite(state.totalFacadeArea) && state.totalFacadeArea > 0 && validFacadeShares(state.facadeShares, state.rows) &&
      !state.functionalUnitError && !state.facadeShareError;
    const rows = state.rows.flatMap((row, index) => {
      const derived = rowDerived(row);
      if (!derived.material && !row.material) return [];
      const price = priceForRow(row, derived);
      const weight = valid ? facadeAreaForType(derived.material?.layer || row.layer) / state.totalFacadeArea : null;
      const intensity = valid && price.cost != null ? price.cost / state.functionalUnitArea : null;
      const contribution = weight === 0 ? 0 : intensity != null && weight != null ? intensity * weight : null;
      return [{ row, index, material: derived.material, ...price,
        error: price.error || (!valid ? "priceInputsInvalid" : null), intensity, contribution }];
    });
    const complete = valid && rows.length > 0 && rows.every((row) => row.contribution != null);
    const priced = rows.filter((row) => row.contribution != null);
    const sum = valid && priced.length ? priced.reduce((total, row) => total + row.contribution, 0) : null;
    return { rows, missing: rows.filter((row) => row.contribution == null), complete: complete && Number.isFinite(sum),
      intensity: Number.isFinite(sum) ? sum : null };
  }

  function renderPriceCard() {
    const result = priceTotals();
    return el(`<section class="card price-summary" aria-labelledby="price-title">
      <div class="result-heading"><h2 class="result-bubble" id="price-title">${t("priceTitle")}</h2>
        <button type="button" class="btn btn-small btn-secondary" data-action="open-price-modal"
          aria-haspopup="dialog" aria-controls="price-modal-overlay">${t("priceDetails")}</button></div>
      <strong id="facade-price" class="price-value" role="status">${fmt(result.intensity)} €/m²</strong>
      ${result.rows.length && !result.complete ? `<strong class="price-partial-label">${t("pricePartial")}</strong>
        <ul class="price-missing-list">${result.missing.map((item) => `<li>${item.index + 1}.
          ${escapeHtml(dataText(item.material?.material || item.row.material))} — ${t(item.error || "priceUnavailable")}</li>`).join("")}</ul>` : ""}
    </section>`);
  }

  function priceModalContent() {
    const result = priceTotals();
    const life = (material) => typeof material?.serviceLife === "number"
      ? `${fmt(material.serviceLife)} ${t("priceYears")}`
      : String(material?.serviceLife || "").toLowerCase() === "same as building"
        ? t("priceLifeBuilding") : material?.serviceLife || "—";
    return `${result.rows.length ? `<div class="table-wrap"><table class="price-layer-table">
        <thead><tr><th>${t("facadeType")}</th><th>${t("material")}</th><th>${t("priceLayer")}</th>
          <th title="${t("pricePercentHint")}">${t("pricePercent")}</th><th>${t("priceServiceLife")}</th></tr></thead>
        <tbody>${result.rows.map((item) => `<tr${item.contribution == null ? ' class="price-missing-row"' : ""}>
          <td>${item.index + 1} · ${escapeHtml(facadeTypeLabel(item.material?.layer || item.row.layer))}</td>
          <td>${item.contribution == null ? "⚠ " : ""}${escapeHtml(dataText(item.material?.material || item.row.material))}
            ${item.error ? `<small class="validation-note">${escapeHtml(t(item.error))}</small>` : ""}</td>
          <td${item.material?.priceKeepSourceUnit ? ' class="price-source"' : ""}>${item.material?.priceKeepSourceUnit
            ? escapeHtml(item.material.pricePerDeclaredUnit ?? "—") : `${fmt(item.intensity)} €/m²`}</td>
          <td>${item.contribution != null && result.intensity > 0 ? `${fmt(item.contribution / result.intensity * 100)}%` : "—"}</td>
          <td>${escapeHtml(life(item.material))}</td>
        </tr>`).join("")}</tbody></table></div>` : `<p>${t("priceNoLayers")}</p>`}`;
  }

  function closePriceModal() {
    state.priceModalOpen = false;
    $("#price-modal-overlay")?.remove();
    $("[data-action='open-price-modal']")?.focus();
  }

  function renderPriceModal() {
    const existing = $("#price-modal-overlay");
    if (!state.priceModalOpen || state.activeTab !== "calculator") {
      state.priceModalOpen = false;
      existing?.remove();
      return;
    }
    const body = priceModalContent();
    if (existing) {
      $(".modal-body", existing).innerHTML = body;
      $("#price-modal-title", existing).textContent = t("priceDetails");
      $("[data-action='close-price-modal']", existing).setAttribute("aria-label", t("convClose"));
      return;
    }
    const overlay = el(`<div class="modal-overlay" id="price-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="price-modal-title">
      <section class="modal card price-modal"><div class="modal-header">
        <h3 id="price-modal-title">${t("priceDetails")}</h3>
        <button type="button" class="btn-icon" data-action="close-price-modal" aria-label="${t("convClose")}">✕</button>
      </div><div class="modal-body">${body}</div></section></div>`);
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); closePriceModal(); }
      if (event.key === "Tab") { event.preventDefault(); $("[data-action='close-price-modal']", overlay).focus(); }
    });
    document.body.appendChild(overlay);
    $("[data-action='close-price-modal']", overlay).focus();
  }

  function totalsForRows(rows, functionalUnitArea, areaForType, shading = state.shading) {
    let a1a3 = 0;
    let a4 = 0;
    const derivedRows = rows.map((row) => rowDerived(row, functionalUnitArea, shading));
    const byFacadeType = {};
    for (const d of derivedRows) {
      a1a3 += d.gwpA1A3 || 0;
      a4 += d.gwpA4 || 0;
      if (!d.material) continue;
      const layer = d.material.layer;
      if (!byFacadeType[layer]) byFacadeType[layer] = { a1a3: 0, a4: 0, total: 0 };
      byFacadeType[layer].a1a3 += (d.gwpA1A3 || 0) / functionalUnitArea;
      byFacadeType[layer].a4 += (d.gwpA4 || 0) / functionalUnitArea;
      byFacadeType[layer].total += d.total / functionalUnitArea;
    }
    const total = a1a3 + a4;
    const project = { a1a3: 0, a4: 0, total: 0, area: 0 };
    for (const layer of FACADE_TYPE_ORDER) {
      const area = areaForType(layer);
      if (layer !== "Shading") project.area += area;
      const intensity = byFacadeType[layer] || { a1a3: 0, a4: 0, total: 0 };
      project.a1a3 += intensity.a1a3 * area;
      project.a4 += intensity.a4 * area;
      project.total += intensity.total * area;
    }
    return { a1a3, a4, total, derivedRows, byFacadeType, project };
  }

  function grandTotals() {
    const totals = totalsForRows(state.rows, state.functionalUnitArea, facadeAreaForType);
    totals.project.area = state.totalFacadeArea;
    return totals;
  }

  function topGwpContributors(contributions) {
    return new Map(contributions.map((value, index) => ({ value, index }))
      .filter(({ value }) => Number.isFinite(value) && value > 0)
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .slice(0, 3).map(({ index }, rank) => [index, rank + 1]));
  }

  function gwpContributionContent(value, rank) {
    return `${rank ? `<span class="gwp-rank" aria-label="${t("gwpTopContributor")} ${rank}">${rank}</span> ` : ""}${value == null ? "-" : `${fmt(value)}%`}`;
  }

  function fireResultDetails(layers) {
    const report = window.thermal.fireLayers(layers);
    const worst = window.thermal.fireClass(layers);
    const exterior = window.thermal.exteriorFireClass(layers);
    const title = (className, candidates) => report.details
      .filter((detail) => className && detail.className === className && candidates.includes(layers[detail.index]))
      .map((detail) => dataText(detail.material.material)).join(", ");
    return {
      "facade-fire-class": { ...worst, title: title(worst.className, layers) },
      "exterior-fire-class": { ...exterior, title: title(exterior.className, exterior.layers) },
    };
  }

  function rowGwpContributions(derivedRows) {
    const unavailable = state.rows.map(() => null);
    if (!Number.isFinite(state.functionalUnitArea) || !(state.functionalUnitArea > 0) ||
        !Number.isFinite(state.totalFacadeArea) || !(state.totalFacadeArea > 0) ||
        !validFacadeShares(state.facadeShares, state.rows) ||
        state.functionalUnitError || state.facadeShareError) return unavailable;
    const contributions = state.rows.map((row, index) => {
      if (!row.material) return null;
      const derived = derivedRows[index];
      const layer = derived.material?.layer || row.layer;
      if (!FACADE_TYPE_ORDER.includes(layer)) return null;
      const area = facadeAreaForType(layer);
      if (area === 0) return 0;
      if (!derived.material || derived.error || !Number.isFinite(derived.gwpA1A3)) return null;
      return derived.gwpA1A3 / state.functionalUnitArea * (area / state.totalFacadeArea);
    });
    if (contributions.some((value, index) => state.rows[index].material && !Number.isFinite(value))) return unavailable;
    const total = contributions.reduce((sum, value) => sum + (value ?? 0), 0);
    if (!Number.isFinite(total) || total === 0) return unavailable;
    return contributions.map((value) => {
      if (value === 0) return 0;
      const percent = value == null ? null : value / total * 100;
      return Number.isFinite(percent) ? percent : null;
    });
  }

  function carbonScore(material) {
    const score = normalizeDatabaseText(material?.rank).trim().replace(/\s+/g, " ");
    // The workbook contains "Medum"; preserve its raw value in the database.
    if (score === "medum") return "medium";
    return ["very low", "low", "medium", "high", "very high"].includes(score) ? score : null;
  }

  function carbonUseGroup(material) {
    const type = normalizeDatabaseText(material.materialType).trim();
    if (type === "paint") return "paint";
    if (type === "mortar/render" || /\b(?:mortar|render|plaster)s?\b/.test(normalizeDatabaseText(material.material))) {
      return "mortar";
    }
    return "other";
  }

  function carbonAlternatives(material) {
    const normalize = (value) => normalizeDatabaseText(value).trim();
    const candidates = state.materials.filter((item) => item !== material &&
      !(item.material === material.material && item.oneClickMaterial === material.oneClickMaterial && item.epdNumber === material.epdNumber) &&
      ["layer", "category"].every((key) => normalize(item[key]) === normalize(material[key])) &&
      carbonUseGroup(item) === carbonUseGroup(material));
    const sameType = (item) => normalize(item.materialType) === normalize(material.materialType);
    // Prefer the same material type, never raw EPD factors with incompatible units.
    const family = (item) => normalize(item.material).replace(/\b(recycled|low carbon|panel|profiles?)\b/g, "").replace(/\s+/g, " ").trim();
    const sameFamily = (item) => family(item) === family(material);
    const tokens = (item) => new Set(normalize(item.material).split(/\W+/).filter((word) =>
      word.length > 2 && !["panel", "recycled", "low", "carbon", "profiles"].includes(word)));
    const sourceTokens = tokens(material);
    const similarity = (item) => [...tokens(item)].filter((word) => sourceTokens.has(word)).length;
    const ordered = candidates.sort((a, b) => Number(sameFamily(b)) - Number(sameFamily(a)) ||
      similarity(b) - similarity(a) || Number(sameType(b)) - Number(sameType(a)) ||
      String(a.materialId || a.material).localeCompare(String(b.materialId || b.material)));
    return ["medium", "low"].map((score) => ({
      score, material: ordered.find((item) => carbonScore(item) === score ||
        score === "medium" && carbonScore(material) === "very high" && carbonScore(item) === "high" && sameFamily(item)) || null,
    }));
  }

  function needsCarbonAlert(material) {
    const score = carbonScore(material);
    return score === "very high" || score === "high" &&
      !(material?.layer === "Transparent" && /^glazing$/i.test(material.category || ""));
  }

  function carbonAlertSelection() {
    const row = state.rows.find((item) => item.id === state.carbonAlertRowId);
    const material = row && rowDerived(row).material;
    return material && needsCarbonAlert(material) ? { row, material } : null;
  }

  function carbonComparison(row, alternative) {
    const intensity = (candidate) => {
      if (!candidate || !Number.isFinite(state.functionalUnitArea) || state.functionalUnitArea <= 0) {
        return { value: null, error: "carbonComparisonUnavailable" };
      }
      const derived = rowDerived(candidate);
      const value = derived.gwpA1A3 == null ? null : derived.gwpA1A3 / state.functionalUnitArea;
      return !derived.error && Number.isFinite(value)
        ? { value, error: null }
        : { value: null, error: derived.error || "carbonComparisonUnavailable" };
    };
    const reference = intensity(row);
    const needsThickness = isSlattedShading(alternative) && ["m3", "kg"].includes(alternative.unit) ||
      CONVERSION_DEFS.some((def) => (alternative.conversionNumbers || []).includes(def.id) &&
        def.workbook.unit === alternative.unit && def.fields.some((field) => field.key === "thickness"));
    const candidate = needsThickness && !(Number.isFinite(alternative.defaultThickness) && alternative.defaultThickness > 0)
      ? { value: null, error: "carbonComparisonThicknessMissing" }
      : intensity({
        layer: alternative.layer, category: alternative.category, materialType: alternative.materialType,
        material: alternative.material, country: alternative.country, oneClickMaterial: alternative.oneClickMaterial,
        quantity: null, thickness: null, holesPercent: 0, conversionInputs: {}, reinforcedConcreteInputs: {},
      });
    const reduction = reference.value > 0 && candidate.value != null
      ? (reference.value - candidate.value) / reference.value * 100 : null;
    return { reference: reference.value, alternative: candidate.value,
      reduction: Number.isFinite(reduction) ? reduction : null,
      error: reference.error || candidate.error || (reference.value <= 0 ? "carbonComparisonPositiveReference"
        : !Number.isFinite(reduction) ? "carbonComparisonUnavailable" : null) };
  }

  function carbonComparisonChart(comparison, score, scale) {
    const { reference, alternative, reduction, error } = comparison;
    const mode = reduction == null ? "unavailable" : reduction < 0 ? "increased" : reduction > 0 ? "reduced" : "unchanged";
    const label = score === "high" ? "carbonScoreHigh" : score === "medium" ? "carbonScoreMedium" : "carbonScoreLow";
    const zero = scale.signed ? 50 : 0;
    const bar = (value, isReference) => {
      const width = scale.extent > 0 && value != null ? Math.abs(value) / scale.extent * (scale.signed ? 50 : 100) : 0;
      const left = value < 0 ? zero - width : zero;
      return `<div class="carbon-bar">
        <div class="carbon-bar-label"><span>${t(isReference ? "carbonComparisonSelected" : label)}</span>
          <strong>${fmt(value)} kgCO₂e/m²</strong></div>
        <div class="carbon-bar-track${value == null ? " is-unavailable" : ""}" aria-hidden="true">
          <span class="carbon-bar-zero" style="left:${zero}%"></span>
          ${value == null ? "" : `<span class="carbon-bar-fill${isReference ? " carbon-bar-reference" : ""}"
            style="left:${left.toFixed(5)}%;width:${width.toFixed(5)}%"></span>`}
        </div></div>`;
    };
    return `<div class="carbon-reduction ${mode}">${reduction == null
      ? `<span class="validation-note">${t(error)}</span>`
      : `<strong>${fmt(Math.abs(reduction))}%</strong><span>${t(reduction < 0 ? "carbonComparisonIncrease"
        : reduction > 0 ? "carbonComparisonReduction" : "carbonComparisonUnchanged")}</span>`}</div>
      <figure class="carbon-comparison"><figcaption>${t("carbonComparisonTitle")}</figcaption>
        ${bar(reference, true)}${bar(alternative, false)}</figure>`;
  }

  function carbonAlertContent(material, row) {
    const alternatives = carbonAlternatives(material).map((item) => ({
      ...item, comparison: item.material ? carbonComparison(row, item.material) : null,
    }));
    const values = alternatives.flatMap((item) => item.comparison
      ? [item.comparison.reference, item.comparison.alternative].filter(Number.isFinite) : []);
    const scale = { extent: Math.max(0, ...values.map(Math.abs)), signed: values.some((value) => value < 0) };
    const group = carbonUseGroup(material);
    const groupLabel = group === "paint" ? material.materialType : group === "mortar"
      ? t(normalizeDatabaseText(material.category).trim() === "interior finish" ? "carbonGroupPlasters" : "carbonGroupMortars") : "";
    return `<div class="carbon-alert-warning"><strong>${escapeHtml(material.material)} ·
        ${t(carbonScore(material) === "high" ? "carbonScoreHigh" : "carbonScoreVeryHigh")}</strong>
      <p id="carbon-alert-description">${t("carbonAlertWarning")}</p></div>
      <p>${t("carbonAlertGroup")}: <strong>${escapeHtml(facadeTypeLabel(material.layer))} /
        ${escapeHtml(material.category)}${groupLabel ? ` / ${escapeHtml(groupLabel)}` : ""}</strong></p>
      <div class="carbon-alternatives">${alternatives.map(({ score, material: alternative, comparison }) => `
        <article class="card carbon-alternative" data-score="${score}">
          <h4>${t(alternative && carbonScore(alternative) === "high" ? "carbonScoreHigh" : score === "medium" ? "carbonScoreMedium" : "carbonScoreLow")}</h4>
          ${alternative ? `<strong>${escapeHtml(alternative.material)}</strong>
            <p>${escapeHtml([alternative.materialType, alternative.country].filter(Boolean).join(" · "))}</p>
            <p class="hint-text">${escapeHtml(alternative.oneClickMaterial || alternative.manufacturer || "")}</p>
            ${carbonComparisonChart(comparison, alternative && carbonScore(alternative) === "high" ? "high" : score, scale)}
            <button type="button" class="btn btn-small btn-secondary" data-action="use-carbon-alternative"
              data-material-index="${state.materials.indexOf(alternative)}">${t("carbonAlertUse")}</button>`
          : `<p>${t("carbonAlertUnavailable")}</p>`}
        </article>`).join("")}</div>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-carbon-alert">${t("carbonAlertKeep")}</button></div>`;
  }

  function closeCarbonAlert() {
    const rowId = state.carbonAlertRowId;
    state.carbonAlertRowId = null;
    $("#carbon-alert-overlay")?.remove();
    if (rowId != null) $(`[data-row="${rowId}"][data-field="material"]`)?.focus();
  }

  function useCarbonAlternative(index) {
    const selection = carbonAlertSelection();
    const alternative = state.materials[index];
    if (!selection || !alternative ||
      !carbonAlternatives(selection.material).some((item) => item.material === alternative)) {
      alert(t("carbonAlertStale"));
      return;
    }
    const { row } = selection;
    closeCarbonAlert();
    for (const key of ["layer", "category", "materialType"]) row[key] = alternative[key];
    handleRowFieldChange({ dataset: { row: String(row.id), field: "material" }, value: String(index) }, { restoreSettings: false });
    setTimeout(() => $(`[data-row="${row.id}"][data-field="material"]`)?.focus(), 0);
  }

  function renderCarbonAlert() {
    const existing = $("#carbon-alert-overlay");
    if (state.warningsModalOpen) {
      existing?.remove();
      return;
    }
    const selection = carbonAlertSelection();
    if (!selection || state.activeTab !== "calculator") {
      state.carbonAlertRowId = null;
      existing?.remove();
      return;
    }
    if (existing) {
      $(".modal-body", existing).innerHTML = carbonAlertContent(selection.material, selection.row);
      $("#carbon-alert-title", existing).textContent = t("carbonAlertTitle");
      $("[data-action='close-carbon-alert']", existing).setAttribute("aria-label", t("convClose"));
      $("[data-action='close-carbon-alert']", existing).focus();
      return;
    }
    const overlay = el(`<div class="modal-overlay" id="carbon-alert-overlay" role="dialog" aria-modal="true"
      aria-labelledby="carbon-alert-title" aria-describedby="carbon-alert-description">
      <section class="modal card carbon-alert"><div class="modal-header">
        <h3 id="carbon-alert-title">${t("carbonAlertTitle")}</h3>
        <button type="button" class="btn-icon" data-action="close-carbon-alert" aria-label="${t("convClose")}">✕</button>
      </div><div class="modal-body">${carbonAlertContent(selection.material, selection.row)}</div></section></div>`);
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeCarbonAlert(); }
      if (event.key === "Tab") {
        const buttons = $all("button", overlay);
        const index = buttons.indexOf(document.activeElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
      }
    });
    document.body.appendChild(overlay);
    $("[data-action='close-carbon-alert']", overlay).focus();
  }

  function projectCarbonGwp(derivedRows, includeFossil) {
    if (!Number.isFinite(state.functionalUnitArea) || !(state.functionalUnitArea > 0) ||
        !Number.isFinite(state.totalFacadeArea) || !(state.totalFacadeArea > 0) ||
        !validFacadeShares(state.facadeShares, state.rows) ||
        state.functionalUnitError || state.facadeShareError) return null;
    let total = 0;
    for (const [index, row] of state.rows.entries()) {
      if (!row.material) continue;
      const derived = derivedRows[index];
      const area = facadeAreaForType(derived.material?.layer || row.layer);
      if (area === 0) continue;
      const biogenic = derived.material?.thermalRole === "ventilated-air-gap" ? 0 : derived.biogenicCarbon;
      if (!derived.material || derived.error || (includeFossil && !Number.isFinite(derived.gwpA1A3)) ||
          !Number.isFinite(biogenic)) return null;
      total += ((includeFossil ? derived.gwpA1A3 : 0) + biogenic) * area / state.functionalUnitArea;
    }
    return Number.isFinite(total) ? total : null;
  }

  function combinedProjectGwp(derivedRows) {
    return projectCarbonGwp(derivedRows,true);
  }

  function biogenicProjectGwp(derivedRows) {
    return projectCarbonGwp(derivedRows,false);
  }

  function biogenicModalContent() {
    const { project, derivedRows } = grandTotals();
    const bio = biogenicProjectGwp(derivedRows);
    const combined = combinedProjectGwp(derivedRows);
    return `<div class="totals-grid">
      <div><span>${t("biogenicArea")}</span><strong>${fmt(bio != null && project.area > 0 ? bio/project.area : null)} kgCO₂e/m²</strong></div>
      <div><span>${t("biogenicProject")}</span><strong>${fmt(bio)} kgCO₂e</strong></div>
      <div><span>${t("combinedGwpIntensity")}</span><strong>${fmt(combined != null && project.area > 0 ? combined/project.area : null)} kgCO₂e/m²</strong></div>
      <div><span>${t("combinedGwpProject")}</span><strong>${fmt(combined)} kgCO₂e</strong></div></div>
      <p class="hint-text">${t("biogenicExplanation")}</p>
      ${bio == null ? `<p class="alert" role="status">${t("biogenicUnavailable")}</p>` : ""}
      ${combined == null ? `<p class="alert" role="status">${t("combinedGwpUnavailable")}</p>` : ""}`;
  }

  function renderBiogenicModal() {
    $("#biogenic-modal-overlay")?.remove();
    if (!state.biogenicModalOpen) return;
    const close = () => {
      state.biogenicModalOpen = false;
      $("#biogenic-modal-overlay")?.remove();
      $("[data-action='open-biogenic-modal']")?.focus();
    };
    const overlay = el(`<div class="modal-overlay" id="biogenic-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="biogenic-modal-title">
      <section class="modal card guide-modal"><div class="modal-header"><h3 id="biogenic-modal-title">${t("biogenicTitle")}</h3>
        <button type="button" class="btn-icon" data-biogenic-close aria-label="${t("convClose")}">✕</button></div>
        <div class="modal-body">${biogenicModalContent()}</div></section></div>`);
    $("[data-biogenic-close]",overlay).addEventListener("click",close);
    overlay.addEventListener("click",(event) => { if (event.target === overlay) close(); });
    overlay.addEventListener("keydown",(event) => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key === "Tab") { event.preventDefault(); $("[data-biogenic-close]",overlay).focus(); }
    });
    document.body.appendChild(overlay);
    $("[data-biogenic-close]",overlay).focus();
  }

  function renderProjectTotalsCard() {
    if (solutionRequirementWarnings().length) {
      return el(`<section class="card totals">
        <h2 class="result-bubble">${t("embodiedEmissionsTitle")}</h2>
        <p class="validation-note">${t("supportTotalsPending")}</p>
        <button type="button" class="btn btn-small support-warning" data-action="open-calculator-warnings"
          data-warning-section="support" aria-haspopup="dialog">${t("supportWarnings")}</button>
      </section>`);
    }
    const { byFacadeType, project } = grandTotals();
    const typeBreakdownHtml = FACADE_TYPE_ORDER
      .filter((layer) => facadeTypesForRows(state.rows).includes(layer) && facadeAreaForType(layer) > 0)
      .map((layer) => {
        const intensity = byFacadeType[layer] || { total: 0 };
        const area = facadeAreaForType(layer);
        const emissions = intensity.total * area;
        const share = project.total > 0 ? (emissions / project.total) * 100 : 0;
        return `<div><span>${facadeTypeLabel(layer)}</span><strong>${fmt(intensity.total)} kgCO₂e/m²</strong><small>${fmt(share, 1)}%</small></div>`;
      })
      .join("");

    return el(`
      <div class="card totals">
        <div class="result-heading"><h2 class="result-bubble">${t("embodiedEmissionsTitle")}</h2>
          <button type="button" class="btn btn-small btn-secondary" data-action="open-biogenic-modal" aria-haspopup="dialog">${t("biogenicTitle")}</button></div>
        <div class="totals-grid">
          <div><span>${t("facadeCarbonIntensity")}</span><strong>${fmt(project.area > 0 ? project.a1a3 / project.area : null)} kgCO₂e/m²</strong></div>
          <div class="project-total-secondary"><span>${t("totalA1A3")}</span><strong>${fmt(project.a1a3)} kgCO₂e</strong></div>
        </div>
        ${typeBreakdownHtml ? `<h3>${t("shareByFacadeType")}</h3><div class="totals-grid">${typeBreakdownHtml}</div>` : ""}
      </div>
    `);
  }

  // ---------- Data loading ----------
  let materialChanges = { additions: [], overrides: {} };
  let materialStorageReadable = true;
  let materialStorageValue = null;
  const materialOrigins = new WeakMap();
  const publishedMaterialKey = (material) => material.materialId
    ? `id:${material.materialId}` : `lookup:${material.lookupKey}`;

  function loadLocalMaterials(published) {
    try {
      const saved = localStorage.getItem(MATERIAL_CHANGES_KEY);
      if (saved !== null) {
        const changes = JSON.parse(saved);
        const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
        if (!isRecord(changes) || !Array.isArray(changes.additions) || !changes.additions.every(isRecord) ||
            !isRecord(changes.overrides) || !Object.values(changes.overrides).every((value) => value === null || isRecord(value))) {
          throw new Error(t("dbLocalInvalid"));
        }
        materialChanges = changes;
      } else {
        materialChanges = { additions: [], overrides: {} };
      }
      materialStorageValue = saved;
      materialStorageReadable = true;
    } catch (error) {
      materialStorageReadable = false;
      console.error("Could not read local material changes", error);
      alert(`${t("dbLocalReadError")}: ${error.message}`);
      return published;
    }
    return published.flatMap((original) => {
      const override = materialChanges.overrides[publishedMaterialKey(original)];
      if (override === null) return [];
      const material = override ? { ...original, ...override } : original;
      materialOrigins.set(material, original);
      return [material];
    }).concat(materialChanges.additions);
  }

  function storeLocalMaterial(index, record) {
    const previous = state.materials[index];
    const additions = [...materialChanges.additions];
    const overrides = { ...materialChanges.overrides };
    const additionIndex = additions.indexOf(previous);
    if (index === -1) additions.push(record);
    else if (additionIndex !== -1) {
      additions.splice(additionIndex, 1, ...(record ? [record] : []));
    } else {
      const original = materialOrigins.get(previous) || previous;
      const key = publishedMaterialKey(original);
      if (record === null) overrides[key] = null;
      else {
        const changes = Object.fromEntries(Object.entries(record).filter(([field, value]) =>
          JSON.stringify(value) !== JSON.stringify(original[field])));
        if (Object.keys(changes).length) overrides[key] = changes;
        else delete overrides[key];
        materialOrigins.set(record, original);
      }
    }
    try {
      if (!materialStorageReadable) throw new Error(t("dbLocalInvalid"));
      if (localStorage.getItem(MATERIAL_CHANGES_KEY) !== materialStorageValue) throw new Error(t("dbLocalReload"));
      const saved = JSON.stringify({ additions, overrides });
      localStorage.setItem(MATERIAL_CHANGES_KEY, saved);
      materialStorageValue = saved;
    } catch (error) {
      console.error("Could not save local material changes", error);
      alert(`${t("dbLocalSaveError")}: ${error.message}`);
      return false;
    }
    materialChanges = { additions, overrides };
    if (index === -1) state.materials.push(record);
    else state.materials.splice(index, 1, ...(record ? [record] : []));
    return true;
  }

  async function loadData() {
    const response = await fetch("./data/materials.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`materials.json: HTTP ${response.status}`);
    const data = await response.json();
    state.materials = loadLocalMaterials(data.materials || []);
    state.materialClasses = data.materialClasses || {};
    state.transportFactors = data.transportFactors || [];
    state.reinforcedConcreteAssumptions = data.reinforcedConcreteAssumptions || state.reinforcedConcreteAssumptions;
    if (state.rows.length === 0) state.rows.push(newRow());
  }

  function calculatorDraft() {
    const { rows, functionalUnitArea, facadeShares, shading, totalFacadeArea, solutionTitle, solutionCatalogueId } = state;
    return { rows, functionalUnitArea, facadeShares, shading, totalFacadeArea, solutionTitle, solutionCatalogueId };
  }

  function restoreCalculatorDraft() {
    try {
      const saved = localStorage.getItem(CALCULATOR_DRAFT_KEY);
      if (saved !== null) {
        const draft = JSON.parse(saved);
        const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
        if (!isRecord(draft) || !Array.isArray(draft.rows) || !draft.rows.every((row) =>
          isRecord(row) && ["layer","category","materialType","material","country"].every((key) =>
            row[key] == null || typeof row[key] === "string")) ||
          !Number.isFinite(draft.functionalUnitArea) || draft.functionalUnitArea <= 0 ||
          !isRecord(draft.facadeShares) || !FACADE_TYPE_ORDER.every((layer) => Number.isFinite(draft.facadeShares[layer])) ||
          !isRecord(draft.shading) || !["continuous","slats"].includes(draft.shading.type) ||
          (draft.shading.orientation === "both" && !["horizontal","vertical"].every((key) => isRecord(draft.shading[key]))) ||
          !(draft.totalFacadeArea === null || Number.isFinite(draft.totalFacadeArea)) || typeof draft.solutionTitle !== "string") {
          throw new Error(t("calculatorDraftInvalid"));
        }
        state.rows = draft.rows.map((row) => ({
          ...row, id: state.nextRowId++, layer:row.layer ?? "", category:row.category ?? "",
          materialType:row.materialType ?? "", material:row.material ?? "", country:row.country ?? "",
        }));
        state.functionalUnitArea = draft.functionalUnitArea;
        state.facadeShares = draft.facadeShares;
        state.shading = draft.shading;
        state.totalFacadeArea = draft.totalFacadeArea ?? NaN;
        state.solutionTitle = draft.solutionTitle;
        state.solutionCatalogueId = state.catalogue.some((item) => item.id === draft.solutionCatalogueId)
          ? draft.solutionCatalogueId : null;
      }
      savedCalculatorDraft = JSON.stringify(calculatorDraft());
      calculatorDraftReadable = true;
    } catch (error) {
      calculatorDraftReadable = false;
      console.error("Could not restore calculator draft", error);
      alert(`${t("calculatorDraftReadError")}: ${error.message}`);
    }
  }

  function saveCalculatorDraft() {
    if (!calculatorDraftReadable) return;
    const draft = JSON.stringify(calculatorDraft());
    if (draft === savedCalculatorDraft) return;
    try {
      localStorage.setItem(CALCULATOR_DRAFT_KEY, draft);
      savedCalculatorDraft = draft;
      calculatorDraftSaveFailed = false;
    } catch (error) {
      if (!calculatorDraftSaveFailed) {
        calculatorDraftSaveFailed = true;
        console.error("Could not save calculator draft", error);
        alert(`${t("calculatorDraftSaveError")}: ${error.message}`);
      }
    }
  }

  // ---------- Rendering ----------
  function render() {
    document.title = t("appTitle");
    $("#app-title").textContent = t("appTitle");
    $("#app-subtitle").textContent = t("appSubtitle");
    $("#lang-toggle").textContent = t("langToggle");
    const contributorButton = $("#contributor-button");
    contributorButton.textContent = t("tabContributors");
    contributorButton.setAttribute("aria-current", state.activeTab === "contributors" ? "page" : "false");
    renderTabs();
    const view = $("#view");
    view.innerHTML = "";
    if (state.activeTab === "calculator") view.appendChild(renderCalculatorTab());
    if (state.activeTab === "database") view.appendChild(renderDatabaseTab());
    if (state.activeTab === "assumptions") view.appendChild(renderAssumptionsTab());
    if (state.activeTab === "contributors") view.appendChild(renderContributorsTab());
    if (state.activeTab === "about") view.appendChild(renderAboutTab());
    if (state.activeTab === "catalogue") view.appendChild(renderCatalogueTab());
    if (state.activeTab === "comparison") view.appendChild(renderComparisonTab());
    saveCalculatorDraft();
    renderCatalogueModal();
    renderCatalogueFolderModal();
    renderGuideModal();
    renderConversionModal();
    renderAssumptionModal();
    renderInfoModal();
    renderMaterialModal();
    renderFireModal();
    renderPriceModal();
    renderBiogenicModal();
    renderEpdModal();
    renderSlatsModal();
    updateShadingDisplay();
    window.thermalUI.refresh();
    window.facadeView.refresh();
    renderCarbonAlert();
  }

  const WARNING_SECTIONS = {
    support: { id: "support-warnings", title: "supportWarnings" },
    general: { id: "calculator-warnings", title: "calculatorWarnings" },
    thermal: { id: "thermal-warnings", title: "thermalWarnings" },
    fire: { id: "fire-warnings", title: "fireWarnings" },
  };

  function warningButton(section) {
    return `<button id="${WARNING_SECTIONS[section].id}" class="calculator-warning-icon${section === "support" ? " support-warning" : ""}" type="button"
      data-action="open-calculator-warnings" data-warning-section="${section}" aria-haspopup="dialog"
      aria-controls="calculator-warnings-overlay" hidden><span aria-hidden="true">⚠</span><span data-warning-count></span></button>`;
  }

  function calculatorWarnings(section = "general") {
    if (section === "support") return solutionRequirementWarnings();
    if (section === "thermal") return [...new Set(window.thermalUI.iconWarnings())];
    if (section === "general") return [...shadingPerforationWarnings(), ...epdWarnings()];
    const report = window.thermal.fireLayers(state.rows.map((row) => rowDerived(row)));
    const warnings = [];
    for (const detail of report.details) {
      if (!detail.material || detail.gap) continue;
      const name = detail.material.material;
      if (!detail.className) warnings.push(`${name}: ${t("fireUnclassifiedNote")}`);
      if (detail.className === "F") warnings.push(`${name}: ${t("fireFNote")}`);
      if (detail.protectors.length) {
        warnings.push(`${name}: ${t("fireProtectionWarning")} ${detail.protectors.map((protector) =>
          `${protector.material.material} (${protector.material.fireReaction})`).join(", ")}.`);
      }
    }
    if (report.hasGap) warnings.push(t("fireGapWarning"));
    if (report.hasGap || report.hasCurtainWall) warnings.push(t("fireBarrierWarning"));
    return [...new Set(warnings)];
  }

  function epdWarnings() {
    const materials = state.rows.map((row) => rowDerived(row).material).filter(Boolean);
    const warnings = [];
    if (materials.some((material) => /\b(generic|averages?)\b/i.test(
      [material.oneClickMaterial, material.materialDetails, material.manufacturer, material.epdNumber].join(" ")))) {
      warnings.push(t("epdGenericWarning"));
    }
    for (const material of materials) {
      const country = normalizeDatabaseText(material.country).trim();
      const hasEpd = [material.epdNumber, material.epdPdf].some((value) =>
        value && !["", "x", "-", "n/a"].includes(String(value).trim().toLowerCase()));
      if (hasEpd && country && !["spain", "espana", "es", "esp", "x", "-", "n/a"].includes(country)) {
        warnings.push(`${material.material} (${material.country}): ${t("epdForeignWarning")}`);
      }
    }
    return [...new Set(warnings)];
  }

  function fireRegulationLink() {
    return `<a href="${window.thermal.FIRE_SOURCE}" target="_blank" rel="noopener noreferrer">${t("fireRegulation")}</a>`;
  }

  function solutionRequirementWarnings() {
    const materials = state.rows.map((row) => rowDerived(row).material).filter(Boolean);
    const warnings = [];
    if (materials.some((material) => material.layer === "Transparent" && material.category === "Glazing") &&
        !materials.some((material) => material.layer === "Transparent" &&
          ["window frame", "curtain wall system", "curtain wall moullions and transoms"].includes(normalizeDatabaseText(material.category)))) {
      warnings.push(t("transparentSupportRequired"));
    }
    if (materials.some((material) => material.layer === "Shading" && material.category === "Shading") &&
        !materials.some((material) => material.layer === "Shading" &&
          ["substructure", "substructure heavy shading", "substructure light shading"].includes(normalizeDatabaseText(material.category)))) {
      warnings.push(t("shadingSupportRequired"));
    }
    return warnings;
  }

  function showNewSupportWarnings(previousWarnings) {
    if (!solutionRequirementWarnings().some((warning) => !previousWarnings.includes(warning))) return;
    state.warningSection = "support";
    state.warningsModalOpen = true;
  }

  function shadingPerforationWarnings() {
    return state.rows.flatMap((row) => {
      const derived = rowDerived(row);
      if (derived.material?.layer !== "Shading" || derived.material.category !== "Shading") return [];
      if (derived.error === "shadingHolesInvalid") return [`${derived.material.material}: ${t("shadingHolesInvalid")}`];
      if (state.shading.type !== "continuous" || state.facadeShares.Shading !== 100 || (row.holesPercent ?? 0) !== 0) return [];
      return [`${derived.material.material}: ${t("shadingFullOpaqueWarning")}`];
    });
  }

  function requireSolutionSupports() {
    if (!solutionRequirementWarnings().length) return true;
    state.warningSection = "support";
    state.warningsModalOpen = true;
    updateWarningsDisplay();
    return false;
  }

  function closeWarningsModal() {
    state.warningsModalOpen = false;
    $("#calculator-warnings-overlay")?.remove();
    $(`#${WARNING_SECTIONS[state.warningSection].id}`)?.focus();
    if (state.carbonAlertRowId !== null) renderCarbonAlert();
  }

  function updateWarningsDisplay() {
    if (!$("#calculator-warnings") || state.activeTab !== "calculator") {
      $("#calculator-warnings-overlay")?.remove();
      state.warningsModalOpen = false;
      return;
    }
    const groups = {};
    for (const [section, config] of Object.entries(WARNING_SECTIONS)) {
      groups[section] = calculatorWarnings(section);
      const button = $(`#${config.id}`);
      if (!button) continue;
      button.hidden = groups[section].length === 0;
      button.title = `${t(config.title)} (${groups[section].length})`;
      button.setAttribute("aria-label", button.title);
      button.querySelector("[data-warning-count]").textContent = groups[section].length;
    }
    const warnings = groups[state.warningSection];
    let overlay = $("#calculator-warnings-overlay");
    if (!state.warningsModalOpen || state.activeTab !== "calculator") {
      overlay?.remove();
      state.warningsModalOpen = false;
      return;
    }
    if (!overlay) {
      overlay = el(`<div class="modal-overlay" id="calculator-warnings-overlay" role="dialog" aria-modal="true" aria-labelledby="calculator-warnings-title">
        <section class="modal card"><div class="modal-header">
          <h3 id="calculator-warnings-title"></h3>
          <button type="button" class="btn-icon" data-action="close-calculator-warnings" aria-label="${t("convClose")}">✕</button>
        </div><div class="modal-body prose" id="calculator-warnings-list"></div></section></div>`);
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { event.preventDefault(); closeWarningsModal(); }
        if (event.key === "Tab") {
          const targets = $all("button, a[href]", overlay);
          const first = targets[0], last = targets[targets.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      });
      document.body.appendChild(overlay);
      $("[data-action='close-calculator-warnings']", overlay).focus();
    }
    overlay.classList.toggle("support-warning-overlay", state.warningSection === "support");
    $("#calculator-warnings-title", overlay).textContent = t(WARNING_SECTIONS[state.warningSection].title);
    $("#calculator-warnings-list", overlay).innerHTML = warnings.length
      ? `<ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}${state.warningSection === "fire" &&
          warning === t("fireBarrierWarning") ? ` ${fireRegulationLink()}` : ""}</li>`).join("")}</ul>`
      : `<p>${t("calculatorNoWarnings")}</p>`;
  }

  function resetSolution() {
    if (!confirm(t("clearSolutionConfirm"))) return false;
    try {
      localStorage.removeItem(CALCULATOR_DRAFT_KEY);
    } catch (error) {
      console.error("Could not clear calculator draft", error);
      alert(`${t("calculatorDraftClearError")}: ${error.message}`);
      return false;
    }
    window.thermalUI.reset();
    state.rows = [newRow()];
    state.functionalUnitArea = 1;
    state.functionalUnitLabel = "m²";
    state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
    state.shading = { type: "continuous", depthMode:"real", depth: null, spacing: null, orientation: "horizontal" };
    state.totalFacadeArea = 1;
    state.calculatorNotice = "";
    state.functionalUnitError = "";
    state.facadeShareError = "";
    state.convModalRowId = null;
    state.fireModalOpen = false;
    state.epdModalOpen = false;
    state.epdRowId = null;
    state.warningsModalOpen = false;
    state.warningSection = "general";
    state.catalogueModalOpen = false;
    state.catalogueEditingId = null;
    state.solutionTitle = "";
    state.solutionCatalogueId = null;
    state.cataloguePreview = null;
    state.cataloguePreviewView = null;
    state.slatsModalOpen = false;
    state.flashRowId = null;
    calculatorDraftReadable = true;
    calculatorDraftSaveFailed = false;
    savedCalculatorDraft = JSON.stringify(calculatorDraft());
    render();
    return true;
  }

  // Material add/edit modal
  function renderMaterialModal() {
    const existing = $("#material-modal-overlay");
    if (existing) existing.remove();
    if (!state.materialModalOpen) return;

    const form = renderMaterialForm();
    const isNew = state.editingMaterialIndex === -1;
    const overlay = el(`
      <div class="modal-overlay" id="material-modal-overlay">
        <div class="modal card">
          <div class="modal-header">
            <h3>${isNew ? t("dbAdd") : t("dbEdit")}</h3>
            <button type="button" class="btn-icon" data-action="close-material-modal" title="${t("convClose")}">✕</button>
          </div>
          <div class="modal-body"></div>
        </div>
      </div>
    `);
    $(".modal-body", overlay).appendChild(form);
    document.body.appendChild(overlay);
  }

  function renderTabs() {
    const tabs = [
      ["calculator", t("tabCalculator"), " tab--primary"],
      ["database", t("tabDatabase"), " tab--primary"],
      ["catalogue", t("tabCatalogue"), " tab--primary"],
      ["comparison", t("tabComparison"), " tab--primary"],
      null,
      ["assumptions", t("tabAssumptions"), " tab--user-guide"],
      ["about", t("tabAbout"), ""],
    ];
    const nav = $("#tabs");
    nav.innerHTML = "";
    for (const entry of tabs) {
      if (!entry) {
        nav.appendChild(el(`<span class="tab-spacer"></span>`));
        continue;
      }
      const [key, label, extra] = entry;
      const btn = document.createElement("button");
      btn.className = "tab" + extra + (state.activeTab === key ? " tab--active" : "");
      btn.textContent = label;
      btn.dataset.tab = key;
      if (state.activeTab === key) btn.setAttribute("aria-current", "page");
      nav.appendChild(btn);
    }
  }

  function el(html) {
    const div = document.createElement("div");
    div.innerHTML = html.trim();
    return div.firstElementChild;
  }

  // Used instead of a wrapping <section> for each tab's root container: a
  // DocumentFragment leaves no element behind once appended (its children
  // are moved directly into the target), so it can't introduce an extra
  // DOM layer between the tab content and #view.
  function frag() {
    return document.createDocumentFragment();
  }

  // ---------- Calculator tab ----------
  function renderCalculatorTab() {
    syncFacadeShares();
    const container = frag();
    const linkedSolution = state.catalogue.find((entry) => entry.id === state.solutionCatalogueId);
    const displayTitle = linkedSolution?.source === "excel" && !linkedSolution.customTitle
      ? dataText(state.solutionTitle) : state.solutionTitle;
    container.appendChild(el(`<div class="solution-title">
      <textarea id="solution-title" rows="1" aria-label="${t("solutionTitle")}" placeholder="${t("solutionUntitled")}">${escapeHtml(displayTitle)}</textarea></div>`));

    const fuBar = el(`
      <div class="fu-bar card">
        <label>${t("functionalUnitLabel")}
          <input type="number" id="fu-area" min="0" step="any" required value="${state.functionalUnitArea}" aria-describedby="fu-hint" />
        </label>
        <p class="hint-text" id="fu-hint">${t("functionalUnitHint")}</p>
      </div>
    `);

    container.appendChild(el(`<div class="calculator-material-class">${materialClassFilter("calculator-material-class", state.calculatorMaterialClass)}</div>`));
    container.appendChild(el(`<div class="layer-order-hint" role="note">
      <strong>${t("layerOrderInterior")}</strong><span aria-hidden="true">↓</span>
      <strong>${t("layerOrderExterior")}</strong>
    </div>`));

    const table = el(`
      <div class="table-wrap card">
        <table class="calc-table">
          <thead>
            <tr>
              <th>${t("facadeType")}</th>
              <th>${t("category")}</th>
              <th>${t("materialType")}</th>
              <th>${t("material")}</th>
              <th>${t("declaredUnit")}</th>
              <th>${t("materialDetails")}</th>
              <th>${t("quantity")}</th>
              <th>${t("gwpDeclared")}</th>
              <th>${t("country")}</th>
              <th>${t("gwpFossilArea")}</th>
              <th title="${t("gwpContributionHint")}">${t("gwpContribution")}</th>
              <th>${t("biogenicArea")}</th>
              <th>${t("comments")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="calc-rows"></tbody>
        </table>
      </div>
    `);
    container.appendChild(table);

    const tbody = $("#calc-rows", table);
    const { derivedRows } = grandTotals();
    const gwpContributions = rowGwpContributions(derivedRows);
    const topContributors = topGwpContributors(gwpContributions);

    state.rows.forEach((row, i) => {
      const d = derivedRows[i];
      const tr = document.createElement("tr");
      if (row.id === state.flashRowId) tr.className = "flash";

      const layerOptions = uniqueLayers()
        .map((l) => `<option value="${escapeHtml(l)}" ${l === row.layer ? "selected" : ""}>${escapeHtml(facadeTypeLabel(l))}</option>`)
        .join("");

      const categoryOptions =
        `<option value="">${t("selectCategory")}</option>` +
        categoriesForLayer(row.layer)
          .map((c) => `<option value="${escapeHtml(c)}" ${c === row.category ? "selected" : ""}>${escapeHtml(c)}</option>`)
          .join("");

      const materialTypeOptions = `<option value="">${t("selectMaterialType")}</option>` +
        materialTypesForCategory(row.layer, row.category)
          .map((type) => `<option value="${escapeHtml(type)}" ${type === row.materialType ? "selected" : ""}>${escapeHtml(type)}</option>`)
          .join("");
      const rowMaterials = row.materialType ? materialsForSelection(row) : [];
      const materialOptions =
        `<option value="">${t("selectMaterial")}</option>` +
        calculatorMaterialOptions(rowMaterials, d.material)
          .map((m) => {
            const sel = m === d.material ? "selected" : "";
            const variants = rowMaterials.filter((item) => item.material === m.material).length > 1;
            const sameCountry = rowMaterials.filter((item) => item.material === m.material && item.country === m.country).length > 1;
            const label = m.material + (variants ? ` (${m.country || "-"})` : "") +
              (sameCountry ? ` · ${m.oneClickMaterial}` : "");
            return `<option value="${state.materials.indexOf(m)}" ${sel}>${materialClassIcon(materialClass(m), true)}${escapeHtml(label)}</option>`;
          })
          .join("");

      const slattedShading = isSlattedShading(d.material);
      const thicknessEditable = hasThicknessScaling(d.material);
      const fixedQuantity = d.material?.unit === "m2" || slattedShading;
      const conversionNeeded = thicknessEditable ||
        d.material && d.material.unit !== "m2" && (d.material.conversionNumbers || []).length > 0;

      tr.innerHTML = `
        <td class="layer-selector-cell">${i === 0 ? `<span class="layer-boundary-label">${t("layerInterior")}</span>` : ""}
          <select data-row="${row.id}" data-field="layer" aria-label="${t("facadeType")}" title="${escapeHtml(facadeTypeLabel(row.layer))}">${layerOptions}</select>
          ${i === state.rows.length-1 ? `<span class="layer-boundary-label">${t("layerExterior")}</span>` : ""}</td>
        <td><select data-row="${row.id}" data-field="category" ${row.category ? `class="category-select" style="--category-color:${window.calc.categoryColor(row.category)}"` : ""} aria-label="${t("category")}" title="${escapeHtml(row.category || t("selectCategory"))}">${categoryOptions}</select></td>
        <td><select data-row="${row.id}" data-field="materialType" aria-label="${t("materialType")}" title="${escapeHtml(row.materialType || t("selectMaterialType"))}" ${row.category ? "" : "disabled"}>${materialTypeOptions}</select></td>
        <td><select class="material-class-select" data-row="${row.id}" data-field="material" aria-label="${t("material")}" title="${escapeHtml(row.material || t("selectMaterial"))}" ${row.materialType ? "" : "disabled"}>${SELECTED_CLASS_OPTION}${materialOptions}</select></td>
        <td>${escapeHtml(d.material?.unit || "-")}</td>
        <td class="material-text"><div class="calc-cell-text" tabindex="0">${escapeHtml(d.material?.materialDetails || "-")}</div></td>
        <td class="qty-cell ${d.automatic && d.material?.unit !== "m2" ? "qty-cell--automatic" : ""} ${conversionNeeded ? "qty-cell--conversion-needed" : ""}" ${conversionNeeded ? `title="${t("conversionNeeded")}"` : ""}>
          ${d.material?.unit === "m2" && !thicknessEditable ? `<span data-row-quantity-value="${row.id}">${fmt(d.quantity, 4)}</span>` : `
          <div class="qty-entry">
            ${conversionNeeded
              ? `<input type="button" class="qty-conversion-trigger" data-action="open-conv-modal" data-row="${row.id}" data-field="quantity" value="${d.quantity == null ? "" : fmt(d.quantity, 4)}" aria-label="${t("quantity")}: ${t("convButtonTitle")}" aria-haspopup="dialog" aria-controls="conv-modal-overlay" title="${t("quantityDefaultHint")}" />`
              : `<input type="number" step="any" min="0" data-row="${row.id}" data-field="quantity" value="${d.quantity ?? ""}" aria-label="${t("quantity")}" title="${t(slattedShading ? "shadingQuantityAutomatic" : fixedQuantity ? "quantityM2Fixed" : "quantityDefaultHint")}" ${fixedQuantity ? "readonly" : ""} />`}
            ${(!fixedQuantity || thicknessEditable) && d.material ? `<span class="quantity-edit-icon" role="img" aria-label="${t("quantityEditable")}" title="${t("quantityEditable")}">&#9998;</span>` : ""}
          </div>`}
        </td>
        <td data-row-gwp="${row.id}">${fmt(d.gwpPerDeclaredUnit)}</td>
        <td>${escapeHtml(d.material?.country || "-")}</td>
        <td data-row-a1a3="${row.id}">${fmt(state.functionalUnitArea > 0 && d.gwpA1A3 != null ? d.gwpA1A3 / state.functionalUnitArea : null)}</td>
        <td data-row-gwp-contribution="${row.id}" class="${topContributors.has(i) ? "gwp-top-contributor" : ""}" title="${t("gwpContributionHint")}">${gwpContributionContent(gwpContributions[i], topContributors.get(i))}</td>
        <td data-row-biogenic="${row.id}">${fmt(state.functionalUnitArea > 0 && d.biogenicCarbon != null ? d.biogenicCarbon / state.functionalUnitArea : null)}</td>
        <td class="material-text"><div class="calc-cell-text" tabindex="0">${escapeHtml(d.material?.comments || "-")}</div></td>
        <td>
          <div class="row-actions">
            <button type="button" class="btn-icon" data-action="move-row-up" data-row="${row.id}" title="${t("moveRowUp")}" aria-label="${t("moveRowUp")}" ${i === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn-icon" data-action="move-row-down" data-row="${row.id}" title="${t("moveRowDown")}" aria-label="${t("moveRowDown")}" ${i === state.rows.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn-icon" data-action="remove-row" data-row="${row.id}" title="${t("remove")}" aria-label="${t("remove")}">✕</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
      // See handleRowFieldChange: attach directly rather than relying on
      // the delegated document.body listener picking up bubbled "change".
      tr.querySelectorAll("select[data-field]").forEach((select) => {
        select.addEventListener("change", () => handleRowFieldChange(select));
      });
    });

    const savedSolution = state.catalogue.find((item) => item.id === (state.catalogueEditingId ?? state.solutionCatalogueId));
    const canOverwrite = savedSolution && savedSolution.source !== "excel" && !savedSolution.locked;
    container.appendChild(el(`<div class="calculator-actions">
      <button class="btn" data-action="add-row" title="${t("addRowHint")}">${t("addRow")}</button>
      <button class="btn btn-secondary" data-action="clear-solution">${t("clearSolution")}</button>
      <div class="catalogue-actions">
        ${warningButton("support")}
        ${warningButton("general")}
        ${canOverwrite ? `<button class="btn" data-action="open-catalogue-modal">${t("catalogueSaveChanges")}</button>` : ""}
        ${canOverwrite ? `<button type="button" class="btn btn-secondary" data-action="catalogue-refresh-thumbnail"
          data-cat-id="${savedSolution.id}" title="${t("catalogueRefreshThumbnailHint")}">${t("catalogueRefreshThumbnail")}</button>` : ""}
        <button class="btn${canOverwrite ? " btn-secondary" : ""}" data-action="catalogue-save-as">${t(savedSolution ? "catalogueSaveAs" : "addToCatalogue")}</button>
        <button type="button" class="btn btn-secondary" data-action="open-epd-modal" aria-haspopup="dialog" aria-controls="epd-modal-overlay">EPD</button>
      </div>
    </div>`));
    container.appendChild(el(`<p class="hint-text">${t("calculatorDraftHint")}</p>`));
    const lower = el(`<div class="calculator-lower"><div class="calculator-inputs"></div><div class="calculator-results"></div><div class="calculator-model"></div></div>`);
    const inputs = $(".calculator-inputs", lower);
    const results = $(".calculator-results", lower);
    inputs.appendChild(fuBar);
    const fireResults = fireResultDetails(derivedRows);
    const fireCard = el(`<section class="card fire-summary">
      <div class="result-heading"><h2 class="result-bubble">${t("fireSummaryTitle")}</h2>
        <div class="result-actions">${warningButton("fire")}
        <button type="button" class="btn btn-small btn-secondary" data-action="open-fire-modal" aria-haspopup="dialog" aria-controls="fire-modal-overlay">${t("fireDetails")}</button></div></div>
      <section class="fire-class-card" aria-labelledby="fire-class-heading">
        <h3 id="fire-class-heading">${t("fireClassHeading")}</h3>
        <strong id="facade-fire-class" title="${escapeHtml(fireResults["facade-fire-class"].title)}" class="fire-badge fire-grade-${fireResults["facade-fire-class"].className || "unknown"}" role="status">${fireResults["facade-fire-class"].className || "—"}</strong>
      </section>
      <section class="fire-class-card" aria-labelledby="exterior-fire-class-heading">
        <h3 id="exterior-fire-class-heading">${t("exteriorFireClassHeading")}</h3>
        <strong id="exterior-fire-class" title="${escapeHtml(fireResults["exterior-fire-class"].title)}" class="fire-badge fire-grade-${fireResults["exterior-fire-class"].className || "unknown"}" role="status">${fireResults["exterior-fire-class"].className || "—"}</strong>
      </section>
    </section>`);

    const facadeShares = el(`
      <section class="card facade-shares">
        <div class="facade-shares-heading"><h3>${t("facadeAreas")}</h3><span class="facade-shares-reminder">${t("facadeSharesReminder")}</span></div>
        <div class="facade-share-inputs">
          ${facadeTypesForRows(state.rows).filter((layer) => layer !== "Shading" || state.shading.type !== "slats").map((layer) => `
            <label>${t(`facadeShare${layer}`)} (%)
              <input type="number" min="0" max="100" step="any" data-facade-share="${layer}" value="${state.facadeShares[layer]}"
                ${layer !== "Shading" && !facadeTypesForRows(state.rows).includes(layer === "Opaque" ? "Transparent" : "Opaque") ? "readonly" : ""} />
              ${layer === "Shading" ? `<small class="hint-text">${t(state.shading.type === "slats" ? "shadingSlatsShareHint" : "shadingContinuousShareHint")}</small>` : ""}
            </label>
          `).join("")}
          <label>${t("totalFacadeArea")} (${state.functionalUnitLabel})
            <input type="number" min="0" step="any" id="total-facade-area" value="${state.totalFacadeArea}" />
          </label>
        </div>
        ${facadeTypesForRows(state.rows).includes("Shading") ? `<div class="shading-controls">
          <label>${t("shadingType")}
            <select id="shading-type">
              <option value="continuous" ${state.shading.type === "continuous" ? "selected" : ""}>${t("shadingContinuous")}</option>
              <option value="slats" ${state.shading.type === "slats" ? "selected" : ""}>${t("shadingSlats")}</option>
            </select>
          </label>
          ${state.shading.type === "slats" ? `<button type="button" class="btn btn-secondary" data-action="open-slats-modal">${t("shadingEditDimensions")}</button>` : ""}
        </div>` : ""}
        ${state.rows.some((row) => rowDerived(row).material?.layer === "Shading" && rowDerived(row).material.category === "Shading") ? `
          <div class="shading-perforations"><h4>${t("shadingHolesTitle")}</h4>
          ${state.rows.map((row) => ({ row, material: rowDerived(row).material }))
            .filter(({ material }) => material?.layer === "Shading" && material.category === "Shading")
            .map(({ row, material }) => `<div class="shading-material-settings"><strong>${escapeHtml(material.material)}</strong>
              <label>${t("shadingHolesTitle")}<span><input type="number" min="0" max="100" step="any" data-row="${row.id}" data-field="holesPercent"
                value="${row.holesPercent ?? 0}" aria-label="${t("shadingHolesTitle")} · ${escapeHtml(material.material)}" /> %</span>
              <small class="validation-note" data-row-holes-error="${row.id}" role="alert" hidden></small>
            </label></div>`).join("")}<p class="hint-text">${t("shadingHolesHint")}</p>
            </div>` : ""}
        ${state.shading.type === "slats" ? "" : `<p class="hint-text">${t("facadeAreasHint")}</p>`}
      </section>
    `);
    inputs.appendChild(facadeShares);
    results.appendChild(renderProjectTotalsCard());
    results.appendChild(renderPriceCard());
    results.appendChild(el(`<section class="card thermal-summary-card">
      <div class="result-heading"><h2 class="result-bubble">${t("thermalTitle")}</h2>
        <div class="result-actions">${warningButton("thermal")}
        <button type="button" class="btn btn-small btn-secondary" data-action="open-thermal-modal">${t("cteCompliance")}</button></div></div>
      <div id="thermal-summary" aria-live="polite"></div>
    </section>`));
    results.appendChild(fireCard);
    $(".calculator-model", lower).appendChild(el(`<section class="card facade-model-card" id="facade-view">
      <div class="result-heading"><h2 class="result-bubble">${t("facadeViewTitle")}</h2><span class="facade-module-size"></span></div>
      <div class="facade-size-controls">
        <label>${t("facadeViewScale")}<select id="facade-view-mode">
          <option value="unit">${t("facadeViewUnit")}</option><option value="total">${t("facadeViewTotal")}</option>
        </select></label>
        <label class="facade-height-control" hidden>${t("facadeViewHeight")} (m)
          <input id="facade-view-height" type="number" min="0" step="any" required />
        </label>
        <p class="facade-size-error validation-note" role="alert" hidden>${t("facadeSizeInvalid")}</p>
      </div>
      <div class="facade-view-toolbar">
        <button type="button" class="btn btn-small btn-secondary" data-facade-control="explode" aria-pressed="false">${t("facadeExplode")}</button>
        <button type="button" class="btn btn-small btn-secondary" data-facade-control="reset">${t("facadeResetView")}</button>
        <button type="button" class="btn btn-small btn-secondary" data-action="modify-category-palette" aria-haspopup="dialog">${t("paletteEdit")}</button>
      </div>
      <div class="facade-canvas-wrap"><canvas tabindex="0" aria-label="${t("facadeCanvasLabel")}"></canvas>
        <p class="facade-view-status" role="status"></p></div>
      <p class="facade-selection" aria-live="polite"></p>
      <p class="hint-text facade-approximation">${t("facadeApproximation")}</p>
      <div class="facade-legend" aria-label="${t("facadeLayerLegend")}"></div>
    </section>`));
    container.appendChild(lower);

    return container;
  }

  function updateShadingDisplay() {
    const errorElement = $("#shading-input-error");
    if (!errorElement) return;
    const ratio = shadingAreaRatio();
    $("#shading-ratio").textContent = `${t("shadingConversion8")}: Σ D / S = ${fmt(ratio, 4)} m²/m²`;
    const errors = ratio == null ? [t("shadingGeometryRequired")] : [];
    if (ratio != null) {
      for (const row of state.rows) {
        const derived = rowDerived(row);
        if (!isSlattedShading(derived.material)) continue;
        const error = derived.error || (!Number.isFinite(derived.gwpPerDeclaredUnit) ? "shadingMaterialDataMissing" : null);
        if (error) errors.push(`${derived.material.material}: ${t(error)}`);
      }
    }
    errorElement.hidden = errors.length === 0;
    errorElement.textContent = [...new Set(errors)].join("\n");
  }

  function closeFireModal() {
    state.fireModalOpen = false;
    $("#fire-modal-overlay")?.remove();
    $('[data-action="open-fire-modal"]')?.focus();
  }

  function renderFireModal() {
    const existing = $("#fire-modal-overlay");
    if (!state.fireModalOpen || state.activeTab !== "calculator") {
      state.fireModalOpen = false;
      existing?.remove();
      return;
    }
    const layers = state.rows.map((row) => rowDerived(row));
    const report = window.thermal.fireLayers(layers);
    const name = (detail) => escapeHtml(detail.material?.material || state.rows[detail.index]?.material || t("fireMaterialMissing"));
    const badge = (className, label, title) => `<strong class="fire-badge fire-grade-${className || "unknown"}"${title ? ` title="${title}"` : ""}>${escapeHtml(label || className || t("fireUnclassified"))}</strong>`;
    const summary = (heading, className, details) => `<section class="fire-highlight">
      <h4>${t(heading)}</h4>${badge(className, null, details.map(name).join(", "))}
      <p>${details.map(name).join(", ") || "—"}</p></section>`;
    const worst = window.thermal.fireClass(layers).className;
    const exterior = window.thermal.exteriorFireClass(layers);
    const body = `
      <p class="hint-text"><a href="https://knowledge.bsigroup.com/products/fire-classification-of-construction-products-and-building-elements-classification-using-data-from-reaction-to-fire-tests-1" target="_blank" rel="noopener noreferrer">EN 13501-1:2018</a></p>
      <div class="fire-highlights">
        ${summary("exteriorFireClassHeading", exterior.className, report.details.filter((detail) =>
          exterior.layers.includes(layers[detail.index])))}
        ${summary("fireClassHeading", worst, report.details.filter((detail) => worst && detail.className === worst))}
      </div>
      <div class="table-wrap"><table class="fire-layer-table">
        <thead><tr><th>${t("facadeType")}</th><th>${t("material")}</th><th>${t("fireEuroclass")}</th><th>${t("euroclassSource")}</th><th>${t("fireObservations")}</th></tr></thead>
        <tbody>${report.details.map((detail) => `<tr>
          <td>${detail.index + 1} · ${escapeHtml(facadeTypeLabel(detail.material?.layer || state.rows[detail.index]?.layer))}</td>
          <td><div class="fire-cell-text" tabindex="0">${name(detail)}</div></td>
          <td>${badge(detail.className, detail.gap ? t("fireNotApplicable") : detail.material?.fireReaction, name(detail))}</td>
          <td><div class="fire-cell-text" tabindex="0">${escapeHtml(detail.material?.euroclassSource || "-")}</div></td>
          <td><div class="fire-cell-text" tabindex="0">${detail.gap ? t("fireGapLayer") : [
            !detail.className ? t("fireUnclassifiedNote") : "",
            detail.className === "F" ? t("fireFNote") : "",
            ...detail.protectors.map((protector) => `${t("fireProtectionWarning")} ${t("fireProtection")
              .replace("{material}", escapeHtml(protector.material.material))
              .replace("{class}", escapeHtml(protector.material.fireReaction))
              .replace("{side}", t(protector.side === "inside" ? "fireInside" : "fireOutside"))}`),
            detail.cavityAdjacent ? t("fireCavityFace") : "",
          ].filter(Boolean).map((note) => `<p>${note}</p>`).join("") || "—"}</div></td>
        </tr>`).join("")}</tbody>
      </table></div>
      ${report.hasGap ? `<section class="fire-cavity-warning" role="alert">
        <h4>${t("fireGapWarningTitle")}</h4><p>${t("fireGapWarning")}</p>
        ${report.exposed.length ? `<p>${t("fireGapExposed")}: <strong>${report.exposed.map(name).join(", ")}</strong>.</p>` : ""}
        ${report.uncertainExposure.length ? `<p>${t("fireGapUnknown")}: <strong>${report.uncertainExposure.map(name).join(", ")}</strong>.</p>` : ""}
        <p>${t("fireGapRecommendation")}</p>
      </section>` : ""}
      ${report.hasGap || report.hasCurtainWall ? `<section class="fire-cavity-warning" role="alert">
        <p>${t("fireBarrierWarning")}</p><p>${fireRegulationLink()}</p>
      </section>` : ""}
      <div class="fire-reference-layout">
      <section>
      <h4 id="fire-reference-heading">${t("fireReferenceTitle")}</h4>
      <table class="fire-reference" aria-labelledby="fire-reference-heading">
        <thead><tr><th scope="col">${t("fireEuroclass")}</th><th scope="col">${t("fireMeaning")}</th></tr></thead>
        <tbody>${[
        ["A1", "fireRefA1"], ["A2", "fireRefA2"], ["B", "fireRefB"], ["C", "fireRefC"],
        ["D", "fireRefD"], ["E", "fireRefE"], ["F", "fireFNote"],
      ].map(([className, key]) => `<tr><th scope="row">${badge(className)}</th><td>${t(key)}</td></tr>`).join("")}</tbody></table>
      </section>
      <div class="fire-suffixes">
        ${[
          ["smoke", "fireSmokeTitle", [["s1", "fireRefS1"], ["s2", "fireRefS2"], ["s3", "fireRefS3"]]],
          ["droplets", "fireDropletsTitle", [["d0", "fireRefD0"], ["d1", "fireRefD1"], ["d2", "fireRefD2"]]],
        ].map(([id, title, rows]) => `<section>
          <h4 id="fire-${id}-heading">${t(title)}</h4>
          <table class="fire-reference" aria-labelledby="fire-${id}-heading">
            <thead><tr><th scope="col">${t("fireClassLabel")}</th><th scope="col">${t("fireMeaning")}</th></tr></thead>
            <tbody>${rows.map(([code, key]) => `<tr><th scope="row">${code}</th><td>${t(key)}</td></tr>`).join("")}</tbody>
          </table></section>`).join("")}
      </div></div>
      <p class="hint-text">${t("fireSuffixNote")}</p>
      <p class="hint-text">${t("fireProtectionLimits")}</p>`;
    if (existing) {
      $(".modal-body", existing).innerHTML = body;
      $("#fire-modal-title", existing).textContent = t("fireModalTitle");
      $("[data-action='close-fire-modal']", existing).title = t("convClose");
      return;
    }
    const overlay = el(`<div class="modal-overlay" id="fire-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="fire-modal-title">
      <div class="modal card fire-modal"><div class="modal-header">
        <h3 id="fire-modal-title">${t("fireModalTitle")}</h3>
        <button type="button" class="btn-icon" data-action="close-fire-modal" title="${t("convClose")}">✕</button>
      </div><div class="modal-body prose">${body}</div></div></div>`);
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeFireModal();
      } else if (event.key === "Tab") {
        const controls = $all("button, a[href]", overlay);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    document.body.appendChild(overlay);
    $("[data-action='close-fire-modal']", overlay).focus();
  }

  function epdReference(material) {
    const reference = material?.epdPdf;
    if (reference == null || (typeof reference === "string" && !reference.trim())) return { url: null, error: null };
    if (typeof reference !== "string") return { url: null, error: t("epdInvalidPdf") };
    try {
      const url = new URL(reference.trim(), document.baseURI);
      const base = new URL(document.baseURI);
      if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.origin === base.origin)) ||
          url.username || url.password || !/\.pdf$/i.test(url.pathname)) {
        return { url: null, error: t("epdInvalidPdf") };
      }
      return { url: url.href, error: null };
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return { url: null, error: t("epdInvalidPdf") };
    }
  }

  function epdModalContent() {
    const layers = state.rows.filter((row) => row.material).map((row) => {
      const material = rowDerived(row).material;
      return { row, name: material?.material || row.material, ...epdReference(material) };
    });
    if (!layers.some((layer) => layer.row.id === state.epdRowId)) {
      state.epdRowId = (layers.find((layer) => layer.url) || layers[0])?.row.id ?? null;
    }
    const selected = layers.find((layer) => layer.row.id === state.epdRowId);
    return `
      ${layers.length ? `<div class="epd-layout"><nav class="epd-layers" aria-label="${t("epdLayers")}">
        ${layers.map((layer) => `<button type="button" class="epd-layer" data-action="select-epd-layer" data-row="${layer.row.id}"
          aria-pressed="${layer.row.id === state.epdRowId}">
          <span>${state.rows.indexOf(layer.row) + 1}. ${escapeHtml(layer.name)}</span>
          <small${layer.error ? ' class="validation-note"' : ""}>${layer.error || (layer.url ? t("epdViewPdf") : "N/A: consulted 10/2026")}</small>
        </button>`).join("")}</nav>
        <section class="epd-document" aria-live="polite">
          <h4>${escapeHtml(selected.name)}</h4>
          ${selected.error ? `<p class="validation-note" role="alert">${selected.error}</p>` : selected.url
            ? `<a class="btn btn-small btn-secondary" href="${escapeHtml(selected.url)}" target="_blank" rel="noopener noreferrer">${t("epdOpenPdf")}</a>
               <iframe src="${escapeHtml(selected.url)}" title="${escapeHtml(selected.name)} — EPD" referrerpolicy="no-referrer"></iframe>`
            : `<p class="epd-unavailable">N/A: consulted 10/2026</p>`}
        </section></div>` : `<p>${t("epdEmpty")}</p>`}
      <details class="epd-instructions"><summary>${t("epdSetup")}</summary>
        <ol><li>${t("epdSetupFiles")}</li><li>${t("epdSetupReference")}</li></ol>
        <code>python tools/link_epds.py</code>
        <p class="hint-text">${t("epdSetupPreserved")}</p>
      </details>`;
  }

  function closeEpdModal() {
    state.epdModalOpen = false;
    $("#epd-modal-overlay")?.remove();
    $('[data-action="open-epd-modal"]')?.focus();
  }

  function renderEpdModal() {
    const existing = $("#epd-modal-overlay");
    if (!state.epdModalOpen || state.activeTab !== "calculator") {
      state.epdModalOpen = false;
      existing?.remove();
      return;
    }
    const body = epdModalContent();
    if (existing) {
      $(".modal-body", existing).innerHTML = body;
      $("#epd-modal-title", existing).textContent = t("epdTitle");
      $("[data-action='close-epd-modal']", existing).setAttribute("aria-label", t("convClose"));
      return;
    }
    const overlay = el(`<div class="modal-overlay" id="epd-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="epd-modal-title">
      <section class="modal card epd-modal"><div class="modal-header">
        <h3 id="epd-modal-title">${t("epdTitle")}</h3>
        <button type="button" class="btn-icon" data-action="close-epd-modal" aria-label="${t("convClose")}">✕</button>
      </div><div class="modal-body">${body}</div></section></div>`);
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeEpdModal(); }
      else if (event.key === "Tab") {
        const controls = $all("button, a[href], summary, iframe", overlay);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    document.body.appendChild(overlay);
    $("[data-action='close-epd-modal']", overlay).focus();
  }

  // ---------- Catalogue modal ----------
  function renderSlatsModal() {
    $("#slats-modal")?.remove();
    if (state.activeTab !== "calculator" || state.shading.type !== "slats") state.slatsModalOpen = false;
    if (!state.slatsModalOpen) return;
    const dialog = el(`<section id="slats-modal" class="card slats-modal" role="dialog" aria-modal="false" aria-labelledby="slats-modal-title">
      <div class="modal-header"><h3 id="slats-modal-title">${t("shadingEditDimensions")}</h3>
        <button type="button" class="btn-icon" data-action="close-slats-modal" aria-label="${t("convClose")}">✕</button></div>
      <label class="shading-orientation">${t("shadingOrientation")}
        <select id="shading-orientation">
          <option value="horizontal" ${(state.shading.orientation || "horizontal") === "horizontal" ? "selected" : ""}>${t("shadingHorizontal")}</option>
          <option value="vertical" ${state.shading.orientation === "vertical" ? "selected" : ""}>${t("shadingVertical")}</option>
          <option value="both" ${state.shading.orientation === "both" ? "selected" : ""}>${t("shadingBoth")}</option>
        </select>
      </label>
      <div class="slats-modal-systems">${window.calc.slatSystems(state.shading).map((system) => `<fieldset class="shading-system">
        <legend>${t(system.orientation === "vertical" ? "shadingVertical" : "shadingHorizontal")}</legend>
        <div class="shading-geometry">${["depth","spacing","angle"].map((key) => {
          const label = t({depth:"shadingDepth",spacing:"shadingSpacing",angle:"shadingAngle"}[key]);
          const id = `slat-${system.orientation}-${key}`, angle = key === "angle";
          return `<div class="slat-dimension">
            <label for="${id}">${label} <small>(${angle ? "°" : "m"})</small></label>
            <input id="${id}" type="number" min="${angle ? "-90" : "0"}" max="${angle ? "90" : "5"}" step="${angle ? "5" : "0.05"}" required
              data-shading-direction="${system.orientation}" data-shading-field="${key}" value="${system[key] == null ? "" : system[key].toFixed(2)}" aria-describedby="shading-input-error" />
            <input type="range" min="${angle ? "-90" : "0"}" max="${angle ? "90" : "5"}" step="${angle ? "5" : "0.05"}"
              value="${system[key] ?? (angle ? 0 : 0.2)}" data-shading-direction="${system.orientation}" data-shading-slider="${key}"
              aria-label="${t(system.orientation === "vertical" ? "shadingVertical" : "shadingHorizontal")} · ${label}" />
          </div>`;
        }).join("")}</div></fieldset>`).join("")}</div>
      <p id="shading-ratio" class="hint-text"></p>
      <p id="shading-input-error" class="validation-note" role="alert" hidden></p>
    </section>`);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        state.slatsModalOpen = false;
        renderSlatsModal();
        $("[data-action='open-slats-modal']")?.focus();
      }
    });
    document.body.appendChild(dialog);
    updateShadingDisplay();
  }

  function renderCatalogueModal() {
    const existing = $("#catalogue-modal-overlay");
    if (existing) existing.remove();
    if (!state.catalogueModalOpen) return;
    const editing = state.catalogue.find((item) => item.id === state.catalogueEditingId);
    const title = state.solutionTitle || editing?.title || "";
    const proposedTitle = state.catalogueSaveAs && title ? `${title} (${t("catalogueCopySuffix")})` : title;
    const overlay = el(`
      <div class="modal-overlay" id="catalogue-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="catalogue-modal-title">
        <div class="modal card" style="max-width:500px;">
          <div class="modal-header">
            <h3 id="catalogue-modal-title">${t(state.catalogueSaveAs ? "catalogueSaveAs" : "catalogueModalTitle")}</h3>
            <button type="button" class="btn-icon" data-action="close-catalogue-modal" title="${t("catalogueCancel")}">&#x2715;</button>
          </div>
          <div class="modal-body">
            <form id="catalogue-form" style="display:flex;flex-direction:column;gap:0.75rem;">
              <label style="display:flex;flex-direction:column;gap:0.25rem;font-size:0.85rem;color:var(--muted);">
                ${t("catalogueTitleLabel")}
                <input type="text" id="cat-title-input" value="${escapeHtml(proposedTitle)}" style="padding:0.4rem 0.5rem;border:1px solid var(--border);border-radius:6px;font-size:0.95rem;" required />
              </label>
              <label style="display:flex;flex-direction:column;gap:0.25rem;font-size:0.85rem;color:var(--muted);">
                ${t("catalogueDescLabel")}
                <textarea id="cat-desc-input" rows="3" style="padding:0.4rem 0.5rem;border:1px solid var(--border);border-radius:6px;font-family:inherit;">${escapeHtml(editing?.description || "")}</textarea>
              </label>
              <img class="catalogue-preview" src="${state.cataloguePreview}" alt="${t("facadeViewTitle")}" />
              ${catalogueThumbnailNote(state.cataloguePreviewView, state.functionalUnitArea, state.totalFacadeArea)}
              <p class="hint-text">${t(editing?.source === "excel" || editing?.locked ? "catalogueCopyHint" : "cataloguePreviewHint")}</p>
              <label style="display:flex;flex-direction:column;gap:0.25rem;font-size:0.85rem;color:var(--muted);">
                ${t("catalogueImageLabel")}
                <input type="file" id="cat-image-input" accept="image/*" style="font-size:0.85rem;" />
              </label>
              <p class="hint-text" style="margin:0;font-size:0.78rem;">${t("catalogueDirHint")}</p>
              <div style="display:flex;gap:0.5rem;">
                <button type="submit" class="btn">${t(state.catalogueSaveAs ? "catalogueSaveAs" : editing ? editing.source === "excel" || editing.locked ? "catalogueSaveCopy" : "catalogueSaveChanges" : "catalogueSave")}</button>
                <button type="button" class="btn btn-secondary" data-action="close-catalogue-modal">${t("catalogueCancel")}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `);
    overlay.addEventListener("keydown",(event) => {
      if (event.key === "Escape") { event.preventDefault(); closeCatalogueModal(); }
      if (event.key === "Tab") {
        const controls = $all("button,input,textarea",overlay);
        const first = controls[0], last = controls[controls.length-1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    overlay.addEventListener("click",(event) => { if (event.target === overlay) closeCatalogueModal(); });
    document.body.appendChild(overlay);
    $("#cat-title-input",overlay).focus();
    if (state.catalogueSaveAs) $("#cat-title-input",overlay).select();
  }

  function closeCatalogueModal() {
    const action = state.catalogueSaveAs ? "catalogue-save-as" : "open-catalogue-modal";
    state.catalogueModalOpen = false;
    state.catalogueSaveAs = false;
    $("#catalogue-modal-overlay")?.remove();
    $(`[data-action="${action}"]`)?.focus();
  }

  function loadCategoryPalette() {
    try {
      const palette = JSON.parse(localStorage.getItem(CATEGORY_PALETTE_KEY) ?? "{}");
      if (!palette || typeof palette !== "object" || Array.isArray(palette)) throw new Error(t("paletteInvalid"));
      window.calc.setCategoryPalette(palette);
      categoryPalette = palette;
    } catch (error) {
      console.error("Could not load category palette", error);
      alert(`${t("paletteLoadError")}: ${error.message}`);
    }
  }

  function openCategoryPalette() {
    const categories = new Map();
    for (const row of [...state.materials, ...state.rows, ...state.catalogue.flatMap((item) => item.rows || [])]) {
      if (row.category?.trim()) categories.set(row.category.trim().toLowerCase(),row.category.trim());
    }
    const choices = [...categories.values()].sort((a,b) => dataText(a).localeCompare(dataText(b),window.i18n.getLang()));
    const dialog = el(`<dialog class="card category-palette-dialog" aria-labelledby="category-palette-title">
      <form><div class="modal-header"><h3 id="category-palette-title">${t("paletteEdit")}</h3>
      <button type="button" class="btn-icon" data-palette-close aria-label="${t("convClose")}">&#x2715;</button></div>
      <p class="hint-text">${t("paletteHint")}</p>
      <div class="category-palette-choices">${choices.map((category,index) => {
        const label = escapeHtml(dataText(category));
        const color = window.calc.categoryColor(category);
        return `<div class="category-palette-row">
          <label for="palette-hex-${index}">${label}</label>
          <input type="color" value="${color}" aria-label="${t("paletteColor")} · ${label}" />
          <input id="palette-hex-${index}" type="text" value="${color.toUpperCase()}"
            aria-label="HEX · ${label}" autocomplete="off" spellcheck="false" required />
        </div>`;
      }).join("")}</div>
      <button type="submit" class="btn">${t("paletteSave")}</button></form></dialog>`);
    const rows = $all(".category-palette-row",dialog);
    for (const row of rows) {
      const picker = $("[type=color]",row), hex = $("[type=text]",row);
      picker.addEventListener("input",() => {
        hex.value = picker.value.toUpperCase();
        hex.setCustomValidity("");
      });
      hex.addEventListener("input",() => {
        const color = window.calc.normalizeHexColor(hex.value);
        hex.setCustomValidity(color ? "" : t("paletteInvalid"));
        if (color) picker.value = color;
      });
    }
    $("[data-palette-close]",dialog).addEventListener("click",() => dialog.close());
    $("form",dialog).addEventListener("submit",(event) => {
      event.preventDefault();
      const palette = Object.assign(Object.create(null),categoryPalette);
      choices.forEach((category,index) => {
        const color = $("[type=color]",rows[index]).value;
        if (color !== window.calc.categoryColor(category)) palette[category.toLowerCase()] = color;
      });
      try {
        localStorage.setItem(CATEGORY_PALETTE_KEY,JSON.stringify(palette));
      } catch (error) {
        console.error("Could not save category palette",error);
        alert(`${t("paletteSaveError")}: ${error.message}`);
        return;
      }
      window.calc.setCategoryPalette(palette);
      categoryPalette = palette;
      render();
      dialog.close();
    });
    dialog.addEventListener("close",() => {
      dialog.remove();
      $("[data-action='modify-category-palette']")?.focus();
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  // ---------- Catalogue tab ----------
  const CATALOGUE_FAMILIES = [
    ["curtain-wall", "catalogueCurtainWall"],
    ["curtain-wall-shading", "catalogueCurtainWallShading"],
    ["ventilated-facade", "catalogueVentilatedFacade"],
    ["etics", "catalogueEtics"],
  ];

  function catalogueFamily(item) {
    const title = normalizeDatabaseText(item.familyTitle || item.title);
    if (/\bcurtain\b/.test(title)) {
      return /\bshading\b/.test(title) || item.rows?.some((row) => row.layer === "Shading")
        ? "curtain-wall-shading" : "curtain-wall";
    }
    if (/\bventilated facade\b/.test(title)) return "ventilated-facade";
    if (/\betics\b/.test(title)) return "etics";
    return "";
  }

  function renameCatalogue(id, title) {
    title = title.trim();
    if (!title) { alert(t("solutionTitleRequired")); return false; }
    const item = state.catalogue.find((entry) => entry.id === id);
    if (!item) { alert(t("catalogueInvalid")); return false; }
    if (item.source === "excel" || item.locked) { alert(t("catalogueProtected")); return false; }
    if (!saveCatalogue(state.catalogue.map((entry) => entry.id === id
      ? { ...entry, familyTitle: entry.familyTitle || entry.title, title, customTitle: title } : entry))) return false;
    if (state.solutionCatalogueId === id) state.solutionTitle = title;
    render();
    return true;
  }

  function catalogueAreaSettings(item) {
    const functionalUnitArea = item.functionalUnitArea ?? 1;
    const totalFacadeArea = item.totalFacadeArea ?? functionalUnitArea;
    let facadeShares = item.facadeShares;
    const automaticShares = facadeShares == null;
    if (automaticShares) {
      const layers = new Set((item.rows || []).map((row) => row.layer));
      const opaque = layers.has("Opaque"), transparent = layers.has("Transparent");
      if (opaque || transparent) {
        facadeShares = {
          Opaque: opaque ? (transparent ? 50 : 100) : 0,
          Transparent: transparent ? (opaque ? 50 : 100) : 0,
          Shading: layers.has("Shading") || catalogueFamily(item) === "curtain-wall-shading" ? 100 : 0,
        };
      } else if (layers.has("Shading")) facadeShares = { Opaque: 0, Transparent: 0, Shading: 100 };
    }
    if (validFacadeShares(facadeShares, item.rows || [])) {
      facadeShares = facadeSharesForRows(item.rows || [], facadeShares);
    }
    return { functionalUnitArea, totalFacadeArea, facadeShares, automaticShares,
      shading: item.shading ?? { type: "continuous", depth: null, spacing: null } };
  }

  function loadCatalogueSolution(item) {
    if (item && (!validShadingSettings(item.shading) ||
        Array.isArray(item.rows) && item.rows.some((row) => !validHolesPercent(row?.holesPercent)))) {
      alert(t("catalogueInvalid"));
      return false;
    }
    if (!Array.isArray(item?.rows) || !item.rows.length) {
      alert(t("catalogueCannotLoad"));
      return false;
    }
    if (state.rows.some((row) => row.material || row.category || row.quantity != null) &&
        !confirm(t("catalogueReplaceConfirm"))) return false;
    const incomplete = catalogueMetrics(item).error !== null;
    state.rows = JSON.parse(JSON.stringify(item.rows)).map((row) => ({
      ...currentMaterialSelection(row),
      id: state.nextRowId++,
      conversionInputs: row.conversionInputs || {},
      reinforcedConcreteInputs: row.reinforcedConcreteInputs || {},
    }));
    const areas = catalogueAreaSettings(item);
    state.shading = window.calc.realSlatSettings(areas.shading);
    if (Number.isFinite(areas.functionalUnitArea) && areas.functionalUnitArea > 0) {
      state.functionalUnitArea = areas.functionalUnitArea;
    }
    if (Number.isFinite(areas.totalFacadeArea) && areas.totalFacadeArea > 0) {
      state.totalFacadeArea = areas.totalFacadeArea;
    }
    if (validFacadeShares(areas.facadeShares, item.rows)) {
      state.facadeShares = { ...areas.facadeShares };
    }
    state.calculatorNotice = incomplete ? "catalogueLoadedIncomplete" : "";
    state.functionalUnitError = "";
    state.facadeShareError = "";
    state.convModalRowId = null;
    state.catalogueEditingId = state.catalogue.includes(item) && item.source !== "excel" && !item.locked ? item.id : null;
    state.solutionTitle = item.title;
    state.solutionCatalogueId = item.id;
    state.activeTab = "calculator";
    return true;
  }

  function catalogueMetrics(item) {
    const unavailable = (error) => ({ intensity: null, error });
    if (!Array.isArray(item.rows)) return unavailable("catalogueLegacy");
    if (!item.rows.length) return unavailable("catalogueNoLayers");
    if (!validShadingSettings(item.shading)) return unavailable("catalogueInputsMissing");
    const areas = catalogueAreaSettings(item);
    if (!(Number.isFinite(areas.functionalUnitArea) && areas.functionalUnitArea > 0) ||
        !(Number.isFinite(areas.totalFacadeArea) && areas.totalFacadeArea > 0) ||
        !validFacadeShares(areas.facadeShares, item.rows)) {
      return unavailable("catalogueAreasMissing");
    }
    for (const row of item.rows) {
      const derived = rowDerived(row, areas.functionalUnitArea, areas.shading);
      if (!derived.material || !FACADE_TYPE_ORDER.includes(derived.material.layer) ||
          !Number.isFinite(derived.quantity) || derived.quantity < 0 || !Number.isFinite(derived.gwpA1A3)) {
        return unavailable("catalogueInputsMissing");
      }
    }
    const totals = totalsForRows(item.rows, areas.functionalUnitArea,
      (layer) => facadeAreaForType(layer, areas.totalFacadeArea, areas.facadeShares, areas.shading), areas.shading);
    const intensity = totals.project.total / areas.totalFacadeArea;
    return Number.isFinite(intensity) ? { intensity, error: null } : unavailable("catalogueInputsMissing");
  }

  function closeCatalogueFolderModal() {
    state.catalogueFolderModalOpen = false;
    state.catalogueFolderEditing = null;
    $("#catalogue-folder-modal")?.remove();
    $("[data-action='catalogue-folder-create']")?.focus();
  }

  function renderCatalogueFolderModal() {
    $("#catalogue-folder-modal")?.remove();
    if (!state.catalogueFolderModalOpen) return;
    const editing = state.catalogueFolderEditing;
    const label = t(editing == null ? "catalogueFolderCreate" : "catalogueFolderRename");
    const overlay = el(`<div class="modal-overlay" id="catalogue-folder-modal" role="dialog" aria-modal="true" aria-labelledby="catalogue-folder-title">
      <section class="modal card catalogue-folder-modal"><div class="modal-header">
        <h3 id="catalogue-folder-title">${label}</h3>
        <button type="button" class="btn-icon" data-action="catalogue-folder-close" aria-label="${t("catalogueCancel")}">✕</button>
      </div><form id="catalogue-folder-form" class="modal-body">
        <label for="catalogue-folder-name">${t("catalogueFolderName")}</label>
        <input id="catalogue-folder-name" name="folder" value="${escapeHtml(editing || "")}" required autocomplete="off">
        <button type="submit" class="btn">${label}</button>
      </form></section></div>`);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeCatalogueFolderModal();
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeCatalogueFolderModal(); }
      if (event.key === "Tab") {
        const controls = [...overlay.querySelectorAll("button,input")];
        if (event.shiftKey && document.activeElement === controls[0]) {
          event.preventDefault(); controls[controls.length-1].focus();
        } else if (!event.shiftKey && document.activeElement === controls[controls.length-1]) {
          event.preventDefault(); controls[0].focus();
        }
      }
    });
    document.body.appendChild(overlay);
    $("#catalogue-folder-name").focus();
  }

  function onCatalogueFolderDrop(event) {
    const target = event.currentTarget;
    target.classList.remove("catalogue-family--drop-target");
    const id = state.catalogueDraggingId;
    if (id == null) return;
    event.preventDefault();
    event.stopPropagation();
    state.catalogueDraggingId = null;
    if (moveCatalogueToFolder(id,target.dataset.catalogueFolderTarget)) render();
  }

  function catalogueFolderNames() {
    return [...new Set([...state.catalogueFolders, ...state.catalogue.filter((item) => item.source !== "excel")
      .map((item) => item.folder).filter(Boolean)])].sort((a,b) => a.localeCompare(b,window.i18n.getLang()));
  }

  function createCatalogueFolder(value) {
    const name = value.trim();
    const folders = catalogueFolderNames();
    if (!name || folders.some((folder) => folder.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      alert(t("catalogueFolderInvalid"));
      return false;
    }
    try {
      const updated = [...folders,name];
      localStorage.setItem("facade-co2-catalogue-folders",JSON.stringify(updated));
      state.catalogueFolders = updated;
      return true;
    } catch (error) {
      console.error("Could not save catalogue folder",error);
      alert(`${t("catalogueSaveError")}: ${error.message}`);
      return false;
    }
  }

  function moveCatalogueToFolder(id, folder) {
    const item = state.catalogue.find((entry) => entry.id === id && entry.source !== "excel");
    if (!item || folder && !catalogueFolderNames().includes(folder)) {
      alert(t("catalogueFolderInvalid"));
      return false;
    }
    return saveCatalogue(state.catalogue.map((entry) => entry === item ? {...entry,folder,sortOrders:{}} : entry));
  }

  function updateCatalogueFolder(name, replacement) {
    const folders = catalogueFolderNames();
    const next = replacement == null ? "" : replacement.trim();
    if (!folders.includes(name) || replacement != null && (!next ||
        folders.some((folder) => folder !== name && folder.toLocaleLowerCase() === next.toLocaleLowerCase()))) {
      alert(t("catalogueFolderInvalid"));
      return false;
    }
    if (replacement == null && !confirm(`${t("catalogueFolderDeleteConfirm")}\n${name}`)) return false;
    const entries = state.catalogue.map((item) => item.source !== "excel" && item.folder === name
      ? {...item,folder:next,...(replacement == null ? {sortOrders:{}} : {})} : item);
    const updatedFolders = folders.filter((folder) => folder !== name);
    if (next) updatedFolders.push(next);
    let previous, entriesWritten = false;
    try {
      previous = localStorage.getItem("facade-co2-catalogue");
      localStorage.setItem("facade-co2-catalogue",JSON.stringify([...entries, ...state.catalogueTrash]));
      entriesWritten = true;
      localStorage.setItem("facade-co2-catalogue-folders",JSON.stringify(updatedFolders));
    } catch (error) {
      console.error("Could not update catalogue folder",error);
      let message = error.message;
      if (entriesWritten) {
        try {
          if (previous == null) localStorage.removeItem("facade-co2-catalogue");
          else localStorage.setItem("facade-co2-catalogue",previous);
        } catch (rollbackError) {
          console.error("Could not restore catalogue after folder update failed",rollbackError);
          message += `; ${rollbackError.message}`;
        }
      }
      alert(`${t("catalogueSaveError")}: ${message}`);
      return false;
    }
    state.catalogue = entries;
    state.catalogueFolders = updatedFolders;
    if (state.catalogueManualFolder === name) state.catalogueManualFolder = next;
    return true;
  }

  function catalogueFolderActions(name) {
    return `<div class="catalogue-folder-actions">
      <button type="button" class="btn-icon" data-action="catalogue-folder-rename" data-folder="${escapeHtml(name)}"
        title="${t("catalogueFolderRename")}" aria-label="${t("catalogueFolderRename")}">✎</button>
      <button type="button" class="btn-icon" data-action="catalogue-folder-delete" data-folder="${escapeHtml(name)}"
        title="${t("catalogueFolderDelete")}" aria-label="${t("catalogueFolderDelete")}">×</button></div>`;
  }

  function renderCatalogueTab() {
    const container = frag();
    container.appendChild(el(`<h2 style="margin:0 0 0.75rem;color:var(--primary-dark);">${t("catalogueTitle")}</h2>`));

    const toolbar = el(`
      <div class="db-toolbar" style="margin-bottom:0.75rem;">
        <button class="btn btn-small btn-secondary" data-action="catalogue-download" style="background:transparent;border:1px solid var(--muted);color:var(--text);padding:0.3rem 0.5rem;font-size:0.75rem;">${t("catalogueDownload")}</button>
        <label class="btn btn-small btn-file" style="background:transparent;border:1px solid var(--muted);color:var(--text);padding:0.3rem 0.5rem;font-size:0.75rem;cursor:pointer;">${t("catalogueImport")}<input type="file" id="catalogue-import-input" accept="application/json" hidden /></label>
        <button type="button" class="btn btn-small" data-action="catalogue-open-comparison">${t("tabComparison")} (${state.comparisonIds.length})</button>
      </div>
    `);
    container.appendChild(toolbar);
    const deleted = state.catalogueTrash.filter((item) => item.deletedAt + CATALOGUE_RETENTION_MS > Date.now());
    container.appendChild(el(`<details class="catalogue-section">
      <summary>${t("catalogueTrash")} (${deleted.length})</summary>
      <p class="hint-text">${t("catalogueTrashHint")}</p>
      ${deleted.map((item) => `<div class="catalogue-section-heading">
        <strong data-no-translate>${escapeHtml(item.title)}</strong>
        <span>${Math.ceil((item.deletedAt + CATALOGUE_RETENTION_MS - Date.now()) / 86400000)} ${t("catalogueDaysLeft")}</span>
        <button type="button" class="btn btn-secondary" data-action="catalogue-restore" data-cat-id="${item.id}">${t("catalogueRestore")}</button>
      </div>`).join("")}</details>`));
    container.appendChild(el(`<label class="catalogue-sort">${t("catalogueOrder")}
      <select id="catalogue-sort">${[
        ["name-asc","catalogueOrderNameAsc"],["name-desc","catalogueOrderNameDesc"],
        ["fossil-asc","catalogueOrderFossilAsc"],["fossil-desc","catalogueOrderFossilDesc"],
        ["combined-asc","catalogueOrderCombinedAsc"],["combined-desc","catalogueOrderCombinedDesc"],
      ].map(([value,label]) => `<option value="${value}"${state.catalogueSort === value ? " selected" : ""}>${t(label)}</option>`).join("")}</select></label>`));

    const presets = state.catalogue.filter((item) => item.source === "excel");
    const selectedFamily = CATALOGUE_FAMILIES.find(([key]) => key === state.catalogueFamily);
    if (selectedFamily) {
      container.appendChild(el(`<div class="catalogue-section-heading">
        <button type="button" class="btn btn-secondary" data-action="catalogue-back">${t("catalogueBack")}</button>
        <h3>${t(selectedFamily[1])}</h3>
      </div>`));
      const entries = presets.filter((item) => catalogueFamily(item) === selectedFamily[0]);
      container.appendChild(entries.length ? renderCatalogueGrid(entries) : el(`<p class="intro">${t("catalogueFamilyEmpty")}</p>`));
      return container;
    }
    const manual = state.catalogue.filter((item) => item.source !== "excel");
    const folder = state.catalogueManualFolder;
    const manualSection = el(`<section class="catalogue-section" data-catalogue-section="manual">
      <h3>${t("catalogueManual")}${folder ? ` · <span data-no-translate>${escapeHtml(folder)}</span>` : ""}</h3>
      <div class="catalogue-section-heading">
        ${folder ? `<button type="button" class="btn btn-secondary" data-action="catalogue-folder-back">${t("catalogueBack")}</button>` : ""}
        ${folder ? catalogueFolderActions(folder) : ""}
        <button type="button" class="btn btn-secondary" data-action="catalogue-folder-create">${t("catalogueFolderCreate")}</button>
      </div>
      <div class="catalogue-folders catalogue-families">
        ${folder ? `<button type="button" class="catalogue-family" data-action="catalogue-folder-back"
          data-catalogue-folder-target="" title="${t("catalogueFolderDrop")}"><strong>${t("catalogueFolderRoot")}</strong></button>` : ""}
        ${catalogueFolderNames().filter((name) => name !== folder).map((name) => `<div class="catalogue-folder-card"><button type="button" class="catalogue-family"
          data-action="catalogue-folder-open" data-folder="${escapeHtml(name)}" data-catalogue-folder-target="${escapeHtml(name)}"
          title="${t("catalogueFolderDrop")}"><strong data-no-translate>${escapeHtml(name)}</strong>
          <span>${manual.filter((item) => item.folder === name).length} ${t("catalogueSolutions")}</span></button>${catalogueFolderActions(name)}</div>`).join("")}
      </div>
      </section>`);
    manualSection.querySelectorAll("[data-catalogue-folder-target]").forEach((target) => {
      target.addEventListener("dragover", (event) => {
        const item = state.catalogue.find((entry) => entry.id === state.catalogueDraggingId && entry.source !== "excel");
        if (!item || (item.folder || "") === target.dataset.catalogueFolderTarget) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        target.classList.add("catalogue-family--drop-target");
      });
      target.addEventListener("dragleave", (event) => {
        if (!target.contains(event.relatedTarget)) target.classList.remove("catalogue-family--drop-target");
      });
      target.addEventListener("drop", onCatalogueFolderDrop);
    });
    const visible = manual.filter((item) => (item.folder || "") === folder);
    manualSection.appendChild(visible.length ? renderCatalogueGrid(visible)
      : el(`<p class="intro">${t(folder ? "catalogueFolderEmpty" : manual.length ? "catalogueUnfiledEmpty" : "catalogueEmpty")}</p>`));
    if (folder) {
      container.appendChild(manualSection);
      return container;
    }
    const presetSection = el(`<section class="catalogue-section" data-catalogue-section="presets">
      <h3>${t("cataloguePresets")}</h3>
      <div class="catalogue-families">${CATALOGUE_FAMILIES.map(([key, label]) => {
        const items = presets.filter((item) => catalogueFamily(item) === key);
        const { thumbnail, thumbnailError } = catalogueThumbnail(items.find((item) => item.imageUrl || item.rows?.length));
        return `<button type="button" class="catalogue-family catalogue-family--preview" data-action="catalogue-family" data-family="${key}">
          ${thumbnail ? `<img src="${escapeHtml(thumbnail)}" alt="" />` : thumbnailError ? `<span>${thumbnailError}</span>` : ""}
          <strong>${t(label)}</strong><span>${items.length} ${t("catalogueSolutions")}</span>
        </button>`;
      }).join("")}</div>
    </section>`);
    const other = presets.filter((item) => !catalogueFamily(item));
    if (other.length) {
      presetSection.appendChild(el(`<h4>${t("catalogueOtherPresets")}</h4>`));
      presetSection.appendChild(renderCatalogueGrid(other));
    }
    container.appendChild(presetSection);
    container.appendChild(manualSection);
    return container;
  }

  function catalogueThumbnailInputs(item) {
    const areas = catalogueAreaSettings(item);
    const area = areas.functionalUnitArea > 0 && Number.isFinite(areas.functionalUnitArea) ? areas.functionalUnitArea : 1;
    const layers = item.rows.map((row) => {
      const derived = rowDerived(row, area, areas.shading);
      return {id:row.id,material:derived.material,thickness:derived.thickness,holesPercent:row.holesPercent};
    });
    return [layers, areas.facadeShares || {}, window.calc.realSlatSettings(areas.shading), areas.totalFacadeArea];
  }

  function catalogueThumbnail(item) {
    if (!item?.rows?.length || item.imageUrl && !item.thumbnailView) return { thumbnail: item?.imageUrl };
    try {
      const inputs = catalogueThumbnailInputs(item);
      return { thumbnail: item.thumbnailView ? window.facadeView.snapshotCatalogue(...inputs,item.thumbnailView)
        : window.facadeView.thumbnail(...inputs) };
    } catch (error) {
      console.error("Could not generate catalogue thumbnail", error);
      return { thumbnail: item.imageUrl, thumbnailError: t("catalogueThumbnailError") };
    }
  }

  function catalogueThumbnailNote(view, functionalUnitArea, totalFacadeArea, savedImage = false) {
    if (view?.mode !== "total" && (view || !savedImage)) return "";
    const note = t("catalogueFullViewNote");
    const factor = totalFacadeArea / functionalUnitArea;
    const areaFormat = new Intl.NumberFormat(window.i18n.getLang(), { maximumSignificantDigits: 6 });
    const conversion = functionalUnitArea !== 1 && Number.isFinite(factor) && factor > 0
      ? " " + t("catalogueFullViewConversion")
        .replace("{unit}", areaFormat.format(functionalUnitArea))
        .replace("{area}", areaFormat.format(totalFacadeArea))
        .replace("{factor}", areaFormat.format(factor))
      : "";
    return `<p class="hint-text catalogue-thumbnail-note">${note}${conversion}</p>`;
  }

  function refreshCatalogueThumbnail(item) {
    if (!item?.rows?.length || item.locked || item.source === "excel") {
      alert(t("catalogueProtected"));
      return false;
    }
    let imageUrl, thumbnailView;
    try {
      thumbnailView = window.facadeView.thumbnailView();
      imageUrl = window.facadeView.snapshotCatalogue(...catalogueThumbnailInputs(item),thumbnailView);
    } catch (error) {
      console.error("Could not capture catalogue thumbnail", error);
      alert(`${t("catalogueThumbnailError")}: ${error.message}`);
      return false;
    }
    return saveCatalogue(state.catalogue.map((entry) => entry === item ? { ...entry, imageUrl, thumbnailView } : entry));
  }

  function renderCatalogueGrid(items) {
    const grid = el(`<div class="catalogue-grid"></div>`);
    const ordered = sortedCatalogue(items);
    for (const item of ordered) {
      const metrics = catalogueMetrics(item);
      const areas = catalogueAreaSettings(item);
      const functionalUnitArea = Number.isFinite(areas.functionalUnitArea) && areas.functionalUnitArea > 0 ? areas.functionalUnitArea : 1;
      const functionalUnit = `${fmt(functionalUnitArea, 4)} ${escapeHtml(item.functionalUnitLabel || "m²")}`;
      const { thumbnail, thumbnailError = "" } = catalogueThumbnail(item);
      const card = el(`
        <div class="catalogue-card${item.locked || item.source === "excel" ? " catalogue-card--locked" : ""}" data-cat-id="${item.id}"
          ${Array.isArray(item.rows) && item.rows.length ? 'data-action="catalogue-load"' : ""}>
          <div class="catalogue-card__header">
            <h3 class="catalogue-card__title"><textarea class="catalogue-title-input" rows="1"
              data-cat-title="${item.id}" aria-label="${t(item.locked || item.source === "excel" ? "catalogueProtected" : "catalogueRename")}" ${item.locked || item.source === "excel" ? "readonly" : ""}
              >${escapeHtml(catalogueDisplayTitle(item))}</textarea></h3>
            <button type="button" class="btn-icon catalogue-drag-handle" draggable="true"
              data-action="catalogue-drag" data-catalogue-drag="${item.id}" aria-label="${t("catalogueMove")}" title="${t("catalogueMove")}">⠿</button>
          </div>
          <div class="catalogue-card__image-wrap" data-cat-id="${item.id}">
            ${thumbnail
              ? `<img src="${escapeHtml(thumbnail)}" class="catalogue-card__image" alt="${t("facadeViewTitle")}" />`
              : `<div class="catalogue-card__image-placeholder"><span>&#x1F5BC;</span></div>`}
            <div class="catalogue-card__gwp-badge" role="status">
              <span>${t("gwpFossilArea")}</span>
              <strong title="${precise(metrics.intensity)} kgCO₂e/m²">${fmt(metrics.intensity)} <small>kgCO₂e/m²</small></strong>
            </div>
            ${thumbnailError ? `<p class="validation-note" role="status">${thumbnailError}</p>` : ""}
            ${item.rows?.length ? `<button type="button" class="btn btn-small btn-secondary" data-action="catalogue-edit" data-cat-id="${item.id}">${t(item.locked || item.source === "excel" ? "catalogueSaveCopy" : "catalogueEditSolution")}</button>` : ""}
            ${!item.locked && item.source !== "excel" ? `<label class="catalogue-card__image-btn" title="${t("catalogueChangeImage")}">${t("catalogueChangeImage")}<input type="file" accept="image/*" data-action="catalogue-change-image" data-cat-id="${item.id}" hidden /></label>` : ""}
          </div>
          ${item.source === "excel" ? "" : catalogueThumbnailNote(item.thumbnailView, functionalUnitArea,
            areas.totalFacadeArea, Boolean(thumbnail && item.imageUrl))}
          ${item.description ? `<p class="catalogue-card__desc">${escapeHtml(item.description)}</p>` : ""}
          <div class="catalogue-card__meta">
            <p class="catalogue-card__desc">${t("functionalUnit")}: <strong title="${precise(functionalUnitArea)} m²">${functionalUnit}</strong></p>
            <div class="catalogue-card__actions">
              <button type="button" class="btn-icon catalogue-lock-btn" data-action="catalogue-toggle-lock" data-cat-id="${item.id}"
                ${item.source === "excel" ? "disabled" : ""}
                title="${t(item.source === "excel" ? "catalogueProtected" : item.locked ? "catalogueUnlock" : "catalogueLock")}" aria-label="${t(item.source === "excel" ? "catalogueProtected" : item.locked ? "catalogueUnlock" : "catalogueLock")}">${item.locked || item.source === "excel" ? "&#x1F512;" : "&#x1F513;"}</button>
              <button type="button" class="btn-icon" data-action="catalogue-delete" data-cat-id="${item.id}" aria-label="${t("catalogueDelete")}"
                ${item.locked || item.source === "excel" ? `disabled title="${t(item.source === "excel" ? "catalogueProtected" : "catalogueDeleteLocked")}"` : `title="${t("catalogueDelete")}"`}>×</button>
            </div>
          </div>
          ${metrics.error ? `<p class="validation-note" role="status">${t(metrics.error)}</p>` : ""}
          ${Array.isArray(item.rows) && item.rows.length ? `<details class="catalogue-card__layers">
            <summary>${t("catalogueLayers")} (${item.rows.length})</summary>
            <ol>${item.rows.map((row) => {
              const derived = rowDerived(row, functionalUnitArea, areas.shading);
              const material = derived.material;
              return `<li>${escapeHtml(row.category)} · ${escapeHtml(row.material || t("catalogueMissingMaterial"))}
                — ${t("quantity")}: ${fmt(derived.quantity)} ${escapeHtml(material?.unit || "")}</li>`;
            }).join("")}</ol>
          </details>` : ""}
          <button type="button" class="btn catalogue-card__load" data-action="catalogue-load" data-cat-id="${item.id}"
            ${!Array.isArray(item.rows) || !item.rows.length ? `disabled title="${t("catalogueCannotLoad")}"` : ""}>${t("catalogueOpenCalculator")}</button>
          <button type="button" class="btn btn-secondary catalogue-compare" data-action="catalogue-compare" data-cat-id="${item.id}"
            aria-pressed="${state.comparisonIds.includes(item.id)}">${t(state.comparisonIds.includes(item.id) ? "comparisonRemove" : "compareSolution")}</button>
        </div>
      `);
      grid.appendChild(card);
    }
    let dragging = null;
    grid.addEventListener("dragstart", (event) => {
      const handle = event.target.closest("[data-catalogue-drag]");
      if (!handle) { event.preventDefault(); return; }
      dragging = Number(handle.dataset.catalogueDrag);
      state.catalogueDraggingId = dragging;
      event.dataTransfer.setData("text/plain", String(dragging));
      event.dataTransfer.effectAllowed = "move";
    });
    grid.addEventListener("dragover", (event) => {
      if (dragging != null && event.target.closest(".catalogue-card")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }
    });
    grid.addEventListener("drop", (event) => {
      const target = event.target.closest(".catalogue-card");
      if (dragging == null || !target) return;
      event.preventDefault();
      const from = ordered.findIndex((item) => item.id === dragging);
      const to = ordered.findIndex((item) => item.id === Number(target.dataset.catId));
      if (moveCatalogue(dragging, Number(target.dataset.catId), from < to)) render();
      dragging = null;
    });
    grid.addEventListener("dragend", () => { dragging = null; state.catalogueDraggingId = null; });
    grid.addEventListener("keydown", (event) => {
      const handle = event.target.closest("[data-catalogue-drag]");
      if (!handle || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const id = Number(handle.dataset.catalogueDrag);
      const direction = ["ArrowRight","ArrowDown"].includes(event.key) ? 1 : -1;
      const next = ordered[ordered.findIndex((item) => item.id === id) + direction];
      if (next && moveCatalogue(id,next.id,direction > 0)) {
        render();
        $(`[data-catalogue-drag="${id}"]`)?.focus();
      }
    });
    return grid;
  }

  function catalogueDisplayTitle(item) {
    return item.source === "excel" && !item.customTitle ? dataText(item.title) : item.title;
  }

  function sortedCatalogue(items) {
    const [metric,direction] = state.catalogueSort.split("-");
    const sign = direction === "desc" ? -1 : 1;
    const collator = new Intl.Collator(window.i18n.getLang(), { sensitivity:"base", numeric:true });
    const values = new Map(items.map((item) => [item.id, metric === "name" ? catalogueDisplayTitle(item)
      : metric === "combined" ? catalogueComparisonMetrics(item).combined : catalogueMetrics(item).intensity]));
    return [...items].sort((a,b) => {
      const ar = a.sortOrders?.[state.catalogueSort], br = b.sortOrders?.[state.catalogueSort];
      if (Number.isFinite(ar) || Number.isFinite(br)) {
        if (!Number.isFinite(ar)) return 1;
        if (!Number.isFinite(br)) return -1;
        if (ar !== br) return ar - br;
      }
      const av = values.get(a.id), bv = values.get(b.id);
      if (metric === "name") return sign * collator.compare(av,bv);
      if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
      return sign * (av-bv);
    });
  }

  function moveCatalogue(id, targetId, after = false) {
    if (id === targetId) return false;
    const item = state.catalogue.find((entry) => entry.id === id);
    const target = state.catalogue.find((entry) => entry.id === targetId);
    if (!item || !target) return false;
    const group = (entry) => entry.source === "excel" ? catalogueFamily(entry) || "other" : `manual:${entry.folder || ""}`;
    if (group(item) !== group(target)) return false;
    const ordered = sortedCatalogue(state.catalogue.filter((entry) => group(entry) === group(item)));
    const moved = ordered.filter((entry) => entry.id !== id);
    moved.splice(moved.findIndex((entry) => entry.id === targetId) + (after ? 1 : 0),0,item);
    let index = 0;
    const entries = state.catalogue.map((entry) => {
      if (group(entry) !== group(item)) return entry;
      const replacement = moved[index];
      return { ...replacement, sortOrders: { ...replacement.sortOrders, [state.catalogueSort]: index++ } };
    });
    return saveCatalogue(entries);
  }

  function catalogueComparisonMetrics(item) {
    const base = catalogueMetrics(item);
    const areas = catalogueAreaSettings(item);
    const result = { item, fossil:base.intensity, combined:null, error:base.error,
      layers:[], types:[], uOpaque:null, uOpening:null, uFacade:null, thermalPartial:false, glassOnly:false };
    if (!item.rows?.length || !Number.isFinite(areas.functionalUnitArea) || areas.functionalUnitArea <= 0 ||
        !Number.isFinite(areas.totalFacadeArea) || areas.totalFacadeArea <= 0 ||
        !validFacadeShares(areas.facadeShares,item.rows) || !validShadingSettings(areas.shading)) return result;
    const derived = item.rows.map((row) => rowDerived(row,areas.functionalUnitArea,areas.shading));
    result.layers = derived.map((d,index) => {
      const row = item.rows[index];
      const layer = d.material?.layer || row.layer;
      const weight = facadeAreaForType(layer,areas.totalFacadeArea,areas.facadeShares,areas.shading) /
        areas.totalFacadeArea / areas.functionalUnitArea;
      const recognized = FACADE_TYPE_ORDER.includes(layer);
      const valid = recognized && d.material && !d.error && Number.isFinite(d.quantity) && d.quantity >= 0 && Number.isFinite(d.gwpA1A3);
      const fossil = recognized && weight === 0 ? 0 : valid ? d.gwpA1A3 * weight : null;
      const bio = d.material?.thermalRole === "ventilated-air-gap" ? 0 : d.biogenicCarbon;
      const combined = recognized && weight === 0 ? 0 : valid && Number.isFinite(bio) ? (d.gwpA1A3+bio)*weight : null;
      return { label:`${index+1}. ${dataText(d.material?.material || row.material || t("catalogueMissingMaterial"))}`,
        layer, category:d.material?.category || row.category || "", material:d.material || row,
        mortar:carbonUseGroup(d.material || row) === "mortar", fossil, combined };
    });
    const sum = (rows,key) => rows.every((row) => Number.isFinite(row[key]))
      ? rows.reduce((total,row) => total+row[key],0) : null;
    result.combined = sum(result.layers,"combined");
    result.types = FACADE_TYPE_ORDER.filter((layer) => result.layers.some((row) => row.layer === layer))
      .map((layer) => ({ layer, label:facadeTypeLabel(layer),
        fossil:sum(result.layers.filter((row) => row.layer === layer),"fossil"),
        combined:sum(result.layers.filter((row) => row.layer === layer),"combined") }));
    const opaque = window.thermal.opaque(derived);
    const glazing = window.thermal.glazing(derived);
    result.uOpaque = areas.facadeShares.Opaque > 0 ? opaque.u : null;
    result.uOpening = areas.facadeShares.Transparent > 0 ? glazing.u : null;
    const fraction = Math.abs(areas.facadeShares.Opaque+areas.facadeShares.Transparent-100) <= 0.1
      ? areas.facadeShares.Transparent/100 : null;
    result.uFacade = window.thermal.facade(opaque.u,glazing.u,fraction);
    result.thermalPartial = areas.facadeShares.Opaque > 0 && (opaque.incomplete ||
      derived.some((d,index) => item.rows[index].layer === "Opaque" && !d.material));
    result.glassOnly = areas.facadeShares.Transparent > 0 && glazing.basis === "glass";
    return result;
  }

  const COMPARISON_COLORS = ["#2563eb","#00b894","#f59e0b","#8b5cf6","#f43f5e","#06b6d4",
    "#e87917","#d946ef","#10b981","#6366f1","#eab308","#ec4899"];
  const COMPARISON_SHARE_COLORS = { Opaque:"#2563eb", Transparent:"#00b894" };

  function comparisonLayerEntries(result, reference, metric) {
    const normalize = (value) => normalizeDatabaseText(value).trim();
    const available = new Set((reference?.layers || []).map((_,index) => index));
    const matches = result.layers.map(() => null);
    const assign = (index, candidates) => {
      if (!candidates.length) return;
      const match = candidates[0];
      matches[index] = reference.layers[match];
      available.delete(match);
    };
    result.layers.forEach((row,index) => {
      assign(index,[...available].filter((candidate) => {
        const other = reference.layers[candidate];
        return normalize(row.category) === normalize(other.category) &&
          ["material","materialType","country","oneClickMaterial"].every((key) => row.material[key] === other.material[key]);
      }));
    });
    const remaining = result.layers.map((row,index) => ({row,index})).filter(({index}) => !matches[index])
      .sort((a,b) => Number(b.row.mortar)-Number(a.row.mortar));
    for (const {row,index} of remaining) {
      let candidates = [...available].filter((candidate) =>
        normalize(reference.layers[candidate].category) === normalize(row.category));
      const mortars = row.mortar ? candidates.filter((candidate) => reference.layers[candidate].mortar) : [];
      if (mortars.length) candidates = mortars;
      assign(index,candidates);
    }
    return result.layers.map((row,index) => ({
      label:row.label, value:row[metric], reference:matches[index]?.[metric] ?? null,
      color:window.calc.categoryColor(row.category),
    }));
  }

  function onComparisonHover(event) {
    const entry = event.target.closest?.("[data-comparison-index]");
    const pie = entry?.closest(".comparison-pie");
    if (!pie) return;
    const active = event.type.endsWith("out") ? event.relatedTarget?.closest?.("[data-comparison-index]") : entry;
    const index = active?.closest(".comparison-pie") === pie ? active.dataset.comparisonIndex : null;
    pie.querySelectorAll(".comparison-legend li").forEach((row) => {
      row.classList.toggle("is-highlighted", row.dataset.comparisonIndex === index);
    });
  }

  function comparisonPieTooltip(value, magnitude) {
    const percent = magnitude ? Math.abs(value) / magnitude * 100 : 0;
    return `${precise(value)} kgCO₂e/m² · ${fmt(percent)}% ${t("comparisonPiePortion")}`;
  }

  function comparisonPieSectors(entries, showPercent = false) {
    const magnitude = entries.reduce((sum,entry) => sum+Math.abs(entry.value),0);
    let angle = -Math.PI/2;
    const labels = [];
    const sectors = entries.map((entry,index) => {
      const portion = magnitude ? Math.abs(entry.value)/magnitude : 0;
      const start = angle;
      angle += portion*2*Math.PI;
      const color = entry.color || COMPARISON_COLORS[index%COMPARISON_COLORS.length];
      const title = comparisonPieTooltip(entry.value, magnitude);
      if (!portion) return "";
      const shape = portion > 1-1e-12 ? `<circle data-comparison-index="${index}" cx="60" cy="60" r="52" fill="${color}">`
        : `<path data-comparison-index="${index}" d="M60 60 L${60+52*Math.cos(start)} ${60+52*Math.sin(start)} A52 52 0 ${portion>0.5?1:0} 1 ${60+52*Math.cos(angle)} ${60+52*Math.sin(angle)} Z" fill="${color}">`;
      const middle = start + portion*Math.PI;
      const radius = portion < 0.06 ? (index%2 ? 43 : 24) : 34;
      const percent = (portion*100).toLocaleString(window.i18n.getLang(), {minimumFractionDigits:1,maximumFractionDigits:1});
      const label = showPercent ? `<text data-export-pie-percent="${index}" x="${60+radius*Math.cos(middle)}"
        y="${60+radius*Math.sin(middle)}" text-anchor="middle" dominant-baseline="central"
        font-size="5" font-weight="700" fill="#172033" stroke="white" stroke-width="1.1" paint-order="stroke">${percent}%</text>` : "";
      labels.push(label);
      return `${shape}<title>${escapeHtml(title)}</title>${portion>1-1e-12 ? "</circle>" : "</path>"}`;
    }).join("");
    return sectors+labels.join("");
  }

  function comparisonPie(entries) {
    if (!entries.length || entries.some((entry) => !Number.isFinite(entry.value))) {
      return `<p class="validation-note" role="status">${t("comparisonMissing")}</p>`;
    }
    const magnitude = entries.reduce((sum,entry) => sum+Math.abs(entry.value),0);
    const total = entries.reduce((sum,entry) => sum+entry.value,0);
    const metricLabel = t(state.comparisonMetric === "combined" ? "combinedGwpIntensity" : "gwpFossilArea");
    const totalHtml = `<figcaption class="comparison-pie-total">${t("comparisonTotal")}
      <strong title="${escapeHtml(metricLabel)} · ${precise(total)} kgCO₂e/m²">${fmt(total)} kgCO₂e/m²</strong></figcaption>`;
    const sectors = comparisonPieSectors(entries);
    const negative = entries.some((entry) => entry.value < 0);
    const relative = state.comparisonMode === "percent";
    return `<div class="comparison-pie">
      <figure>${magnitude ? `<svg viewBox="0 0 120 120" role="img" aria-label="${t("comparisonPieLabel")}">${sectors}</svg>`
        : `<p class="hint-text">${t("comparisonZero")}</p>`}${totalHtml}</figure>
      <div class="comparison-pie-values">${relative ? "" : "<small>kgCO₂e/m²</small>"}
      <ul class="comparison-legend">${entries.map((entry,index) => {
        const change = comparisonDifference(entry.value,entry.reference);
        const value = relative ? change == null ? "-" : `${fmt(change)}%` : fmt(entry.value);
        const title = comparisonPieTooltip(entry.value, magnitude);
        const color = entry.color || COMPARISON_COLORS[index%COMPARISON_COLORS.length];
        return `<li tabindex="0" data-comparison-index="${index}" title="${escapeHtml(title)}" style="--layer-color:${color}">
          <span class="comparison-swatch" style="background:${color}"></span>
          <span class="comparison-material" data-no-translate>${escapeHtml(entry.label)}</span><strong>${value}</strong></li>`;
      }).join("")}</ul></div></div>
      ${relative && entries.some((entry) => comparisonDifference(entry.value,entry.reference) == null)
        ? `<small class="hint-text">${t("comparisonLayerUnavailable")}</small>` : ""}
      ${negative ? `<details class="comparison-pie-note"><summary>${t("comparisonSigned")}</summary><p class="hint-text">${t("comparisonMagnitude")}</p></details>` : ""}`;
  }

  function comparisonDifference(value,reference) {
    const result = Number.isFinite(value) && Number.isFinite(reference) && reference !== 0
      ? (value-reference)/Math.abs(reference)*100 : null;
    return Number.isFinite(result) ? result : null;
  }

  function comparisonBars(entries, reference, unit) {
    const { percent, values, min, max, span, zero } = comparisonBarScale(entries,reference);
    return `${percent && (!Number.isFinite(reference) || reference === 0)
      ? `<p class="validation-note">${t("comparisonReferenceZero")}</p>` : ""}
      ${percent ? `<div class="comparison-axis"><span></span><div><span>${fmt(min)}%</span><span>0%</span><span>+${fmt(max)}%</span></div><span></span></div>` : ""}
      <div class="comparison-bars">${entries.map((entry,index) => {
        const value = values[index];
        const left = Number.isFinite(value) ? (Math.min(0,value)-min)/span*100 : zero;
        const width = Number.isFinite(value) ? Math.abs(value)/span*100 : 0;
        const color = percent ? value < 0 ? "#00a76f" : value > 0 ? "#e5484d" : "#94a3b8"
          : COMPARISON_COLORS[index%COMPARISON_COLORS.length];
        const changeTitle = percent && Number.isFinite(value)
          ? `${t(value <= 0 ? "comparisonReduction" : "comparisonIncrease")}: ${precise(Math.abs(entry.value-reference))} ${unit}`
          : `${precise(value)} ${unit}`;
        return `<div class="comparison-bar-row" title="${precise(value)} ${percent ? "%" : unit}">
          <span><span data-no-translate>${escapeHtml(entry.label)}</span>${entry.isReference && percent ? `<small class="comparison-reference-badge">${t("comparisonReference")}</small>` : ""}</span>
          <div class="comparison-track" aria-hidden="true" style="--zero:${zero}%"><i title="${escapeHtml(changeTitle)}" style="left:${left}%;width:${width}%;background:${color}"></i></div>
          <strong>${fmt(value)} ${percent ? "%" : unit}${percent && value === 0 ? `<small class="comparison-no-change">${t("comparisonNoImprovement")}</small>` : ""}</strong></div>`;
      }).join("")}</div>`;
  }

  function comparisonBarScale(entries, reference) {
    const percent = state.comparisonMode === "percent";
    const values = entries.map((entry) => percent ? comparisonDifference(entry.value,reference) : entry.value);
    const finite = values.filter(Number.isFinite);
    const bound = Math.max(100,...finite.map(Math.abs));
    const min = percent ? -bound : Math.min(0,...finite), max = percent ? bound : Math.max(0,...finite);
    const span = max-min || 1;
    return {percent,values,min,max,span,zero:-min/span*100};
  }

  function comparisonShareEntries(result, reference, metric) {
    const contribution = (data, layer) => {
      const type = data?.types.find((entry) => entry.layer === layer);
      return type ? type[metric] : data?.types.length ? 0 : null;
    };
    const entries = FACADE_TYPE_ORDER.map((layer) => ({
      label:facadeTypeLabel(layer),value:contribution(result,layer),reference:contribution(reference,layer),
      color:layer === "Shading" ? window.calc.categoryColor("Shading") : COMPARISON_SHARE_COLORS[layer],
    }));
    const active = entries.filter((entry) => entry.value !== 0 || Number.isFinite(entry.reference) && entry.reference !== 0);
    return active.length ? active : entries;
  }

  function comparisonDownloadButton(chart, id) {
    return `<button type="button" class="btn btn-small btn-secondary chart-download" data-action="comparison-download"
      data-chart="${chart}"${id == null ? "" : ` data-cat-id="${id}"`}>${t("chartDownload")}</button>`;
  }

  function comparisonSharePies(results, reference, metric) {
    return `<div class="comparison-share-pies">${results.map((result) => {
      return `<article${state.comparisonMode === "percent" && result === reference ? ' class="comparison-is-reference"' : ""}>
        ${state.comparisonMode === "percent" && result === reference ? `<span class="comparison-reference-badge">${t("comparisonReference")}</span>` : ""}
        <h4 data-no-translate>${escapeHtml(catalogueDisplayTitle(result.item))}</h4>
        ${comparisonPie(comparisonShareEntries(result,reference,metric))}
        ${comparisonDownloadButton("shares",result.item.id)}</article>`;
    }).join("")}</div>`;
  }

  function comparisonData() {
    const selected = state.comparisonIds.map((id) => state.catalogue.find((item) => item.id === id)).filter(Boolean);
    const reference = selected.find((item) => item.id === state.comparisonReference) || selected[0];
    const results = selected.map(catalogueComparisonMetrics);
    const referenceResult = results.find((result) => result.item.id === reference?.id);
    const orderedResults = referenceResult ? [referenceResult,...results.filter((result) => result !== referenceResult)] : results;
    return {selected,reference,referenceResult,orderedResults};
  }

  function renderComparisonTab() {
    const container = frag();
    const {selected,reference,referenceResult,orderedResults} = comparisonData();
    const metric = state.comparisonMetric;
    const metricLabel = t(metric === "combined" ? "combinedGwpIntensity" : "gwpFossilArea");
    container.appendChild(el(`<section class="comparison-setup"><h2>${t("tabComparison")}</h2><p class="hint-text">${t("comparisonIntro")}</p>
      <button type="button" class="btn btn-secondary" data-action="comparison-catalogue">${t("comparisonBrowse")}</button>
      <div class="comparison-selected">${selected.map((item) => `<button type="button" class="comparison-chip"
        data-action="comparison-remove" data-cat-id="${item.id}" title="${t("comparisonRemove")}">
        <span data-no-translate>${escapeHtml(catalogueDisplayTitle(item))}</span><span aria-hidden="true">×</span></button>`).join("")}</div>
      <div class="comparison-controls">
        <div class="comparison-control"><span>${t("comparisonCarbon")}</span>
          <button type="button" class="comparison-toggle" data-action="comparison-toggle-metric"
            aria-pressed="${metric === "combined"}">${metricLabel}<span aria-hidden="true">↔</span></button></div>
        <div class="comparison-control"><span>${t("comparisonDisplay")}</span>
          <button type="button" class="comparison-toggle" data-action="comparison-toggle-mode"
            aria-pressed="${state.comparisonMode === "percent"}">${t(state.comparisonMode === "values" ? "comparisonValues" : "comparisonPercent")}<span aria-hidden="true">↔</span></button></div>
        ${state.comparisonMode === "percent" ? `<label class="comparison-reference-picker">${t("comparisonReference")}<select id="comparison-reference"${selected.length ? "" : " disabled"}>
          ${selected.map((item) => `<option value="${item.id}"${reference?.id === item.id ? " selected" : ""} data-no-translate>${escapeHtml(catalogueDisplayTitle(item))}</option>`).join("")}
        </select></label>` : ""}
      </div></section>`));
    if (!selected.length) {
      container.appendChild(el(`<p class="intro">${t("comparisonChoose")}</p>`));
      return container;
    }
    const overview = el(`<div class="comparison-overview"></div>`);
    overview.appendChild(el(`<section class="card comparison-total"><h3>${metricLabel}</h3>${comparisonBars(orderedResults.map((result) => ({
      label:catalogueDisplayTitle(result.item),value:result[metric],isReference:result === referenceResult })),referenceResult?.[metric],"kgCO₂e/m²")}
      ${comparisonDownloadButton("total")}</section>`));
    overview.appendChild(el(`<section class="card comparison-thermal"><h3>${t("comparisonFacadeU")} · W/m²K</h3>
      ${comparisonBars(orderedResults.map((result) => ({label:catalogueDisplayTitle(result.item),value:result.uFacade,isReference:result === referenceResult})),
        referenceResult?.uFacade,"W/m²K")}${comparisonDownloadButton("thermal")}
      <p class="comparison-operational-warning"><strong>${t("comparisonOperationalTitle")}</strong>${t("comparisonOperationalWarning")}</p></section>`));
    container.appendChild(overview);
    container.appendChild(el(`<section class="card comparison-shares"><h3>${t("comparisonTypes")}</h3>
      ${comparisonSharePies(orderedResults,referenceResult,metric)}</section>`));
    const pies = el(`<div class="comparison-solutions"></div>`);
    for (const result of orderedResults) {
      pies.appendChild(el(`<section class="card comparison-solution${state.comparisonMode === "percent" && result === referenceResult ? " comparison-is-reference" : ""}">
        <h3>${t("comparisonLayers")}</h3>
        ${state.comparisonMode === "percent" && result === referenceResult ? `<span class="comparison-reference-badge">${t("comparisonReference")}</span>` : ""}
        <div class="comparison-solution-heading"><h4 data-no-translate>${escapeHtml(catalogueDisplayTitle(result.item))}</h4>
          <strong title="${escapeHtml(metricLabel)} · ${precise(result[metric])} kgCO₂e/m²">${fmt(result[metric])} kgCO₂e/m²</strong></div>
        ${result.error ? `<p class="validation-note">${t(result.error)}</p>` : ""}
        ${comparisonPie(comparisonLayerEntries(result,referenceResult,metric))}
        ${comparisonDownloadButton("layers",result.item.id)}
        </section>`));
    }
    container.appendChild(pies);
    return container;
  }

  function comparisonChartData(chart, id) {
    const {referenceResult,orderedResults} = comparisonData();
    if (!orderedResults.length) throw new Error(t("comparisonChoose"));
    const metric = state.comparisonMetric;
    const metricLabel = t(metric === "combined" ? "combinedGwpIntensity" : "gwpFossilArea");
    const referenceLabel = state.comparisonMode === "percent"
      ? `${t("comparisonReference")}: ${catalogueDisplayTitle(referenceResult.item)}` : "";
    if (chart === "total" || chart === "thermal") {
      const field = chart === "total" ? metric : "uFacade";
      return {kind:"bars",title:chart === "total" ? metricLabel : t("comparisonFacadeU"),subtitle:referenceLabel,
        unit:chart === "total" ? "kgCO₂e/m²" : "W/m²K",reference:referenceResult[field],
        entries:orderedResults.map((result) => ({label:catalogueDisplayTitle(result.item),value:result[field]}))};
    }
    if (!["layers","shares"].includes(chart)) throw new Error(t("chartDownloadError"));
    const result = orderedResults.find((entry) => entry.item.id === id);
    if (!result) throw new Error(t("comparisonChoose"));
    return {kind:"pie",title:t(chart === "layers" ? "comparisonLayers" : "comparisonTypes"),
      subtitle:catalogueDisplayTitle(result.item),context:[metricLabel,referenceLabel].filter(Boolean).join(" · "),
      unit:"kgCO₂e/m²",entries:chart === "layers" ? comparisonLayerEntries(result,referenceResult,metric)
        : comparisonShareEntries(result,referenceResult,metric)};
  }

  function chartTextLines(value, limit) {
    return (String(value).replace(/\s+/g," ").trim().match(new RegExp(`.{1,${limit}}(?:\\s|$)|.{1,${limit}}`,"gu")) || [""])
      .map((line) => line.trim());
  }

  function chartSvgText(lines, x, y, size = 16, anchor = "start", weight = 400, color = "#172033") {
    return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}" fill="${color}">${lines.map((line,index) =>
      `<tspan x="${x}" dy="${index ? size*1.35 : 0}">${escapeHtml(line)}</tspan>`).join("")}</text>`;
  }

  function chartSvgLabelValue(label, value, x, y) {
    const lines = chartTextLines(label, 60);
    if (lines[lines.length-1].length + value.length > 62) lines.push("");
    const markup = lines.map((line,index) => `<text x="${x}" y="${y+index*20}" font-size="14">${escapeHtml(line)}${index === lines.length-1
      ? `<tspan dx="${line ? 7 : 0}" font-weight="700">${escapeHtml(value)}</tspan>` : ""}</text>`).join("");
    return {markup,height:lines.length*20};
  }

  function comparisonChartSvg(data) {
    let top = 30;
    let content = "";
    for (const [text,size,limit,weight,color] of [
      [data.title,18,52,700,"#1d4ed8"],[data.subtitle,15,62,700,"#172033"],[data.context,12,76,400,"#666"],
    ]) {
      if (!text) continue;
      const lines = chartTextLines(text,limit);
      content += chartSvgText(lines,24,top,size,"start",weight,color);
      top += lines.length*size*1.35+8;
    }
    content += chartSvgText([state.comparisonMode === "percent" ? t("comparisonPercent") : data.unit],24,top,12,"start",400,"#666");
    top += 16;
    let height;
    if (data.kind === "pie") {
      if (!data.entries.length || data.entries.some((entry) => !Number.isFinite(entry.value))) {
        throw new Error(t("comparisonMissing"));
      }
      const magnitude = data.entries.reduce((sum,entry) => sum+Math.abs(entry.value),0);
      const total = data.entries.reduce((sum,entry) => sum+entry.value,0);
      content += magnitude ? `<g transform="translate(150 ${top}) scale(2.5)">${comparisonPieSectors(data.entries,state.comparisonMode === "values")}</g>`
        : chartSvgText(chartTextLines(t("comparisonZero"),45),300,top+150,14,"middle");
      content += chartSvgText([`${t("comparisonTotal")}: ${fmt(total)} ${data.unit}`],300,top+310,15,"middle",700);
      let y = top+345;
      data.entries.forEach((entry,index) => {
        const value = state.comparisonMode === "percent" ? comparisonDifference(entry.value,entry.reference) : entry.value;
        const label = Number.isFinite(value) ? `${fmt(value)}${state.comparisonMode === "percent" ? "%" : ""}` : "-";
        const row = chartSvgLabelValue(entry.label,label,46,y);
        content += `<rect x="24" y="${y-10}" width="12" height="12" rx="2" fill="${entry.color || COMPARISON_COLORS[index%COMPARISON_COLORS.length]}"/>${row.markup}`;
        y += row.height+9;
      });
      height = Math.max(640,y+16);
    } else {
      const {percent,values,min,max,span,zero} = comparisonBarScale(data.entries,data.reference);
      content += chartSvgText([`${fmt(min)}${percent ? "%" : ""}`],24,top,11)
        +chartSvgText([`${fmt(max)}${percent ? "%" : ""}`],576,top,11,"end");
      top += 22;
      if (percent && (!Number.isFinite(data.reference) || data.reference === 0)) {
        const lines = chartTextLines(t("comparisonReferenceZero"),76);
        content += chartSvgText(lines,24,top,12);
        top += lines.length*20+15;
      }
      let y = top;
      data.entries.forEach((entry,index) => {
        const value = values[index];
        const row = chartSvgLabelValue(entry.label,Number.isFinite(value) ? `${fmt(value)} ${percent ? "%" : data.unit}` : "-",24,y+14);
        const left = Number.isFinite(value) ? (Math.min(0,value)-min)/span*552 : zero*5.52;
        const width = Number.isFinite(value) ? Math.abs(value)/span*552 : 0;
        const color = percent ? value < 0 ? "#00a76f" : value > 0 ? "#e5484d" : "#94a3b8"
          : COMPARISON_COLORS[index%COMPARISON_COLORS.length];
        const barY = y+row.height+6;
        content += row.markup
          +`<rect x="24" y="${barY}" width="552" height="16" rx="4" fill="#eef2f6"/>
          <rect x="${24+left}" y="${barY}" width="${width}" height="16" rx="3" fill="${color}"/>
          <path d="M${24+zero*5.52} ${barY-2}v20" stroke="#64748b"/>`;
        y = barY+38;
      });
      height = Math.max(640,y+8);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="${Math.ceil(height)}" viewBox="0 0 600 ${Math.ceil(height)}">
      <rect width="100%" height="100%" fill="white"/><g font-family="'Segoe UI', Roboto, Helvetica, Arial, sans-serif" fill="#172033">${content}</g></svg>`;
  }

  async function downloadComparisonChart(chart, id, button) {
    if (button) button.disabled = true;
    let sourceUrl;
    try {
      const data = comparisonChartData(chart,id);
      const svg = comparisonChartSvg(data);
      sourceUrl = URL.createObjectURL(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}));
      const image = await new Promise((resolve,reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(t("chartDownloadError")));
        img.src = sourceUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth*2;
      canvas.height = image.naturalHeight*2;
      const context = canvas.getContext("2d");
      if (!context) throw new Error(t("chartDownloadError"));
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const blob = await new Promise((resolve,reject) => canvas.toBlob((result) =>
        result ? resolve(result) : reject(new Error(t("chartDownloadError"))),"image/png"));
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `${[data.title,data.subtitle].filter(Boolean).join(" - ").replace(/[<>:"/\\|?*\x00-\x1f]/g,"-").slice(0,160)}.png`;
        link.hidden = true;
        document.body.appendChild(link);
        try { link.click(); } finally { link.remove(); }
      } finally {
        setTimeout(() => URL.revokeObjectURL(url),1000);
      }
    } catch (error) {
      console.error("Could not export comparison chart",error);
      alert(error.message === t("chartDownloadError") ? error.message : `${t("chartDownloadError")}: ${error.message}`);
    } finally {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      if (button) button.disabled = false;
    }
  }

  // ---------- Conversions tab ----------
  const CONVERSION_DEFS = [
    {
      id: 1,
      workbook: { inputs: { thickness: "D9" }, highlighted: "D10", result: "D10", gwp: "D12", unit: "m3" },
      title: { en: "1 — m³ to functional unit", es: "1 — m³ a unidad funcional" },
      fields: [{ key: "thickness", label: { en: "Thickness (m)", es: "Espesor (m)" }, default: 0.15 }],
      resultUnit: "m³/m²",
    },
    {
      id: 2,
      workbook: { inputs: {}, highlighted: "K9", result: "1/K9", gwp: "K11", unit: "unit" },
      title: { en: "2 — Per unit (e.g. curtain wall)", es: "2 — Por unidad (p. ej. muro cortina)" },
      fields: [],
      fixedFields: [{ key: "areaServedByUnit", label: { en: "Area served by EPD unit (m²)", es: "Área cubierta por unidad EPD (m²)" }, value: 10.5 }],
      resultUnit: "units/m²",
    },
    {
      id: 3,
      workbook: { inputs: { density: "D19", thickness: "D20" }, highlighted: "D21", result: "D21", gwp: "D23", unit: "kg" },
      title: { en: "3 — kg to functional unit", es: "3 — kg a unidad funcional" },
      fields: [
        { key: "thickness", label: { en: "Thickness (m)", es: "Espesor (m)" }, default: 0.001 },
      ],
      fixedFields: [{ key: "density", label: { en: "Assumed density (kg/m³)", es: "Densidad asumida (kg/m³)" }, value: 1437, savedInput: true }],
      resultUnit: "kg/m²",
    },
    {
      id: 4,
      workbook: { inputs: { length: "K20", height: "K21" }, highlighted: "K23", result: "K23", gwp: "K25", unit: "unit" },
      title: { en: "4 — Per unit (bricks)", es: "4 — Por unidad (ladrillos)" },
      fields: [
        { key: "length", label: { en: "Length (m)", es: "Largo (m)" }, default: 0.215 },
        { key: "height", label: { en: "Height (m)", es: "Alto (m)" }, default: 0.06 },
      ],
      resultUnit: "units/m²",
    },
    {
      id: 5,
      workbook: { inputs: { kgPerMetre: "D29", metrePerM2: "D30" }, highlighted: "D31", result: "D31", gwp: "D33", unit: "kg" },
      title: { en: "5 — kg to functional unit (structural steel)", es: "5 — kg a unidad funcional (acero estructural)" },
      fields: [
        { key: "metrePerM2", label: { en: "m of steel per m² of façade", es: "m de acero por m² de fachada" }, default: 1.5 },
      ],
      fixedFields: [{ key: "kgPerMetre", label: { en: "Assumed steel mass (kg/m)", es: "Masa de acero asumida (kg/m)" }, value: 45, savedInput: true }],
      resultUnit: "kg/m²",
    },
    {
      id: 6,
      workbook: { inputs: { length: "K31", height: "K32" }, highlighted: "K34", result: "K34", gwp: "K36", unit: "unit" },
      title: { en: "6 — Per unit (blocks placed vertically)", es: "6 — Por unidad (bloques en vertical)" },
      fields: [
        { key: "length", label: { en: "Length (m)", es: "Largo (m)" }, default: 0.44 },
        { key: "height", label: { en: "Height (m)", es: "Alto (m)" }, default: 0.215 },
      ],
      resultUnit: "units/m²",
    },
    {
      id: 7,
      workbook: { inputs: { windowHeight: "D39", windowWidth: "D40", kgPerMetre: "D44" }, highlighted: "D46", result: "D45", gwp: "D48", unit: "m" },
      title: { en: "7 — m to functional unit (window frames)", es: "7 — m a unidad funcional (marcos de ventana)" },
      fields: [
        { key: "windowHeight", label: { en: "Window height (m)", es: "Alto de ventana (m)" }, default: 1.5 },
        { key: "windowWidth", label: { en: "Window width (m)", es: "Ancho de ventana (m)" }, default: 1.5 },
      ],
      resultUnit: "m/m²",
    },
    {
      id: 8,
      workbook: { inputs: { depth: "K50", spacing: "K51" }, highlighted: "K52", result: "K52", gwp: "K55", unit: "m2" },
      title: { en: "8 — Perpendicular shading panels", es: "8 — Paneles de sombra perpendiculares" },
      fields: [
        { key: "depth", label: { en: "Depth, D (m)", es: "Profundidad, D (m)" }, default: 0.3 },
        { key: "spacing", label: { en: "Spacing, S (m)", es: "Espaciado, S (m)" }, default: 1.2 },
      ],
      resultUnit: "m²/m²",
      resultHelp: {
        en: "If declared unit is m², enter this value directly as Quantity. If it's kg, use conversion 9 next.",
        es: "Si la unidad declarada es m², introduce este valor directamente como Cantidad. Si es kg, usa la conversión 9 a continuación.",
      },
    },
    {
      id: 9,
      workbook: { inputs: { kgPerM2Panel: "Q52" }, highlighted: "Q53", result: "Q53", gwp: "Q55", unit: "kg" },
      title: { en: "9 — Combined panel system (declared unit in kg)", es: "9 — Sistema de panel combinado (unidad declarada en kg)" },
      fields: [],
      fixedFields: [
        { key: "kgPerM2Panel", label: { en: "Assumed panel mass (kg/m²)", es: "Masa de panel asumida (kg/m²)" }, value: 10, savedInput: true },
        { key: "panelAreaPerM2", label: { en: "Panel area per m² of façade", es: "Área de panel por m² de fachada" }, sourceConversionId: 8 },
      ],
      resultUnit: "kg/m²",
    },
  ];

  function conversionValuesForRow(def, row) {
    const savedInputs = row.conversionInputs && row.conversionInputs[def.id] || {};
    const material = window.calc.findMaterial(state.materials, row.material, row.country, row);
    const values = {};
    for (const field of def.fields) {
      values[field.key] = field.key === "thickness" && material?.unit === def.workbook.unit
        ? physicalThickness(row, material) ?? field.default : savedInputs[field.key] ?? field.default;
    }
    for (const field of def.fixedFields || []) {
      values[field.key] = field.sourceConversionId
        ? conversionValueForRow(field.sourceConversionId, row)
        : field.savedInput ? savedInputs[field.key] ?? field.value : field.value;
    }
    if (def.id === 3 && isSlattedShading(material)) values.density = savedInputs.density ?? material.density;
    if (def.id === 9 && isSlattedShading(material)) {
      const thickness = physicalThickness(row,material);
      const density = row.conversionInputs?.[3]?.density ?? material.density;
      values.kgPerM2Panel = Number.isFinite(thickness) && thickness > 0 && Number.isFinite(density) && density > 0
        ? window.calc.conversions[3]({thickness,density}) : null;
    }
    return values;
  }

  function physicalThickness(row, material) {
    if (material?.unit === "m2") return hasThicknessScaling(material)
      ? row.thickness ?? shadingReferenceThickness(row,material) : material.defaultThickness ?? null;
    if (row.thickness != null) return row.thickness;
    if (row.reinforcedConcreteApplied) return row.reinforcedConcreteApplied.thickness;
    const def = CONVERSION_DEFS.find((item) => (material?.conversionNumbers || []).includes(item.id) &&
      item.workbook.unit === material.unit && item.fields.some((field) => field.key === "thickness"));
    return (def && row.conversionInputs?.[def.id]?.thickness) ?? material?.defaultThickness ?? null;
  }

  function validConversionValues(values) {
    const positiveFields = ["thickness", "density", "length", "height", "areaServedByUnit", "windowHeight", "windowWidth", "spacing"];
    return Object.entries(values).every(([key, value]) => Number.isFinite(value) &&
      (positiveFields.includes(key) ? value > 0 : value >= 0));
  }

  function setRowConversionInput(row, conversionId, key, value) {
    const def = CONVERSION_DEFS.find((item) => item.id === conversionId);
    const material = rowDerived(row).material;
    if (material?.unit === "m2" && !isShadingMaterial(material)) return "quantityM2Fixed";
    if (!def || !material || !def.fields.some((field) => field.key === key)) return "conversionInputInvalid";
    const candidate = { ...row, conversionInputs: { ...row.conversionInputs,
      [conversionId]: { ...row.conversionInputs?.[conversionId], [key]: value } } };
    if (key === "thickness" && material.unit === def.workbook.unit) candidate.thickness = value;
    const values = conversionValuesForRow(def, candidate);
    if (!validConversionValues(values)) return "conversionInputInvalid";
    const compatible = material.unit === def.workbook.unit && (material.conversionNumbers || []).includes(def.id);
    const dependent = def.id === 8 && material.unit === "kg" && (material.conversionNumbers || []).includes(9);
    const quantity = compatible ? window.calc.conversions[def.id](values) * state.functionalUnitArea
      : dependent ? conversionValueForRow(9, candidate) * state.functionalUnitArea : null;
    if ((compatible || dependent) && (!Number.isFinite(quantity) || quantity < 0)) return "conversionInputInvalid";
    if (compatible && key === "thickness") return setRowThickness(row, value);
    row.conversionInputs = candidate.conversionInputs;
    if (compatible || dependent) row.quantity = quantity;
    saveConversionSettings(row);
    return null;
  }

  function conversionValueForRow(conversionId, row) {
    if (conversionId === 8 && isSlattedShading(window.calc.findMaterial(state.materials,row.material,row.country,row))) return shadingAreaRatio();
    const def = CONVERSION_DEFS.find((conversion) => conversion.id === conversionId);
    return def ? window.calc.conversions[conversionId](conversionValuesForRow(def, row)) : null;
  }

  function updateQuantityInput(row) {
    const input = $(`[data-row="${row.id}"][data-field="quantity"]`);
    const derived = rowDerived(row);
    const value = $(`[data-row-quantity-value="${row.id}"]`);
    if (value) value.textContent = fmt(derived.quantity, 4);
    if (input) {
      if (input !== document.activeElement || input.type === "button") {
        input.value = derived.quantity == null ? "" : input.type === "button" ? fmt(derived.quantity, 4) : String(derived.quantity);
      }
      if (input.type === "number") input.placeholder = derived.automatic && derived.quantity != null ? String(derived.quantity) : "";
      input.closest(".qty-cell")?.classList.toggle("qty-cell--automatic", derived.automatic);
    }
  }

  function setRowThickness(row, value) {
    const thickness = window.thermal.number(value);
    const material = rowDerived(row).material;
    if (material?.unit === "m2" && !hasThicknessScaling(material)) return "quantityM2Fixed";
    if (!(thickness > 0) || !material) return "thermalThicknessInvalid";
    if (hasThicknessScaling(material) && !["kg","m3"].includes(material.unit) && !(shadingReferenceThickness(row,material) > 0)) {
      return "shadingThicknessReferenceRequired";
    }
    const area = window.thermal.number(state.functionalUnitArea);
    if (!(area > 0)) return "thermalThicknessAreaInvalid";
    const conversionId = material.unit === "m3" ? 1 : material.unit === "kg" &&
      (isShadingMaterial(material) || !(material.conversionNumbers || []).length || material.conversionNumbers.includes(3)) ? 3 : null;
    const def = CONVERSION_DEFS.find((item) => item.id === conversionId);
    const values = def ? { ...conversionValuesForRow(def, row), thickness } : null;
    if (conversionId === 3) {
      if (!(material.conversionNumbers || []).includes(3)) values.density = material.density;
      values.density = window.thermal.number(values.density);
      if (!(values.density > 0)) return "thermalThicknessDensityInvalid";
    }
    let quantity = conversionId ? window.calc.conversions[conversionId](values) * area : row.quantity;
    let applied = null;
    let override = row.gwpPerDeclaredUnitOverride;
    if (row.reinforcedConcreteApplied) {
      applied = { ...row.reinforcedConcreteApplied, thickness };
      const inputs = row.reinforcedConcreteInputs || {};
      if (inputs.concreteGwpPerM2 == null && inputs.concreteGwpPerM3 != null && inputs.concreteGwpPerM3 !== "") {
        applied.concreteGwpPerM2 = reinforcedConcreteAssumptions({ ...inputs, thickness }).concreteGwpPerM2;
      }
      override = window.calc.reinforcedConcrete(applied).totalGwpPerM2;
      if (!Number.isFinite(override)) return "thermalThicknessConversionInvalid";
      quantity = area;
    }
    if (conversionId && !Number.isFinite(quantity)) return "thermalThicknessConversionInvalid";
    row.thickness = thickness;
    row.quantity = quantity;
    if (conversionId && (material.conversionNumbers || []).includes(conversionId)) {
      row.conversionInputs = { ...row.conversionInputs, [conversionId]: values };
    }
    if (applied) {
      row.reinforcedConcreteApplied = applied;
      row.gwpPerDeclaredUnitOverride = override;
    }
    if (row.reinforcedConcreteApplied || /reinforced/i.test(material.material) && material.unit === "m2") {
      row.reinforcedConcreteInputs = { ...row.reinforcedConcreteInputs, thickness };
    }
    saveConversionSettings(row);
    updateQuantityInput(row);
    updateTotalsDisplay(false);
    return null;
  }

  function reinforcedConcreteAssumptions(inputs) {
    return {
      density: inputs.density ?? 2400,
      steelGwpPerKg: inputs.steelGwpPerKg ?? 1.6,
      concreteGwpPerM2: inputs.concreteGwpPerM2 ?? (inputs.concreteGwpPerM3 != null && inputs.concreteGwpPerM3 !== "" ? inputs.concreteGwpPerM3 * (inputs.thickness ?? 0.2) : 90),
    };
  }

  function buildConversionCard(def, lang, row) {
    const savedInputs = conversionValuesForRow(def, row);
    const material = window.calc.findMaterial(state.materials, row.material, row.country, row);
    const canApplyToQuantity = material && material.unit === def.workbook.unit;
    const card = el(`
      <div class="card conv-card" data-conv="${def.id}" data-row-id="${row.id}">
        <h3>${def.id === 8 && isSlattedShading(material) ? t("shadingConversion8") : def.title[lang]}</h3>
        <div class="conv-fields"></div>
        <p class="conv-field-fixed conv-assumptions" data-conv-assumptions></p>
        ${(def.fixedFields || []).map((field) => `<div class="conv-field-fixed${def.id === 2 ? " conv-workbook-highlight" : ""}"><span>${def.id === 9 && field.key === "kgPerM2Panel" && isSlattedShading(material) ? t("shadingPanelMass") : field.label[lang]}${field.sourceConversionId ? ` (${t("calculatedByConversion")} ${field.sourceConversionId})` : field.savedInput ? "" : ` (${t("fixedByWorkbook")})`}</span><strong data-fixed-field="${field.key}"></strong></div>`).join("")}
        <div class="conv-result${def.workbook.result === def.workbook.highlighted ? " conv-workbook-highlight" : ""}" data-workbook-result="${def.workbook.result}">${t("convResult")}: <strong data-result></strong> ${def.resultUnit.replace("/m²", "")} / ${fmt(state.functionalUnitArea, 4)} m²</div>
        <p class="validation-note" data-conv-input-error role="alert" hidden></p>
        ${!canApplyToQuantity && def.id !== 8 ? `<p class="hint-text" role="alert">${lang === "es" ? "Unidad incompatible: el resultado no se puede aplicar a" : "Incompatible unit: the result cannot be applied to"} ${material ? material.unit : "-"}.</p>` : ""}
        ${def.resultHelp ? `<p class="hint-text">${def.resultHelp[lang]}</p>` : ""}
        ${canApplyToQuantity ? `<button type="button" class="btn" data-action="apply-conv-result" data-row="${row.id}" disabled>${t("applyConversionResult")}</button>` : ""}
      </div>
    `);
    const fieldsWrap = $(".conv-fields", card);
    if (def.id === 8 && isSlattedShading(material)) fieldsWrap.textContent = t("shadingSharedGeometry");
    for (const f of def.id === 8 && isSlattedShading(material) ? [] : def.fields) {
      fieldsWrap.appendChild(
        el(`
          <label>${f.label[lang]}
            <input type="number" step="any" data-conv-field="${f.key}" value="${savedInputs[f.key] ?? f.default}" />
          </label>
        `)
      );
    }
    updateConversionResult(card, def);
    return card;
  }

  function buildReinforcedConcreteCard(lang, row) {
    const savedInputs = row.reinforcedConcreteInputs || {};
    const material = window.calc.findMaterial(state.materials, row.material, row.country, row);
    const rc = el(`
      <div class="card conv-card" data-row-id="${row.id}">
        <h3>${t("reinforcedConcreteTitle")}</h3>
        <p class="hint-text">${t("reinforcedConcreteIntro")}</p>
        <div class="conv-fields" id="rc-fields">
          <label>${lang === "es" ? "Espesor (m)" : "Thickness (m)"}<input type="number" step="any" data-rc-field="thickness" value="${physicalThickness(row, material) ?? 0.2}" /></label>
        </div>
        <div class="conv-field-fixed"><span>${lang === "es" ? "Densidad asumida (kg/m³)" : "Assumed density (kg/m³)"}</span><strong data-rc-assumption="density"></strong></div>
        <div class="conv-field-fixed"><span>${lang === "es" ? "GWP acero asumido (kgCO2e/kg)" : "Assumed steel GWP (kgCO2e/kg)"}</span><strong data-rc-assumption="steelGwpPerKg"></strong></div>
        <div class="conv-field-fixed"><span>${lang === "es" ? "GWP hormigón asumido (kgCO2e/m²)" : "Assumed concrete GWP (kgCO2e/m²)"}</span><strong data-rc-assumption="concreteGwpPerM2"></strong></div>
        <p class="conv-field-fixed conv-assumptions" data-rc-assumptions></p>
        <div class="conv-result" id="rc-result" data-workbook-result="R26"></div>
        <p class="validation-note" data-conv-input-error role="alert" hidden></p>
        <button type="button" class="btn" data-action="apply-rc-result" data-row="${row.id}" disabled>${t("applyConversionResult")}</button>
      </div>
    `);
    rc._declaredUnit = material ? material.unit : "m2";
    rc._assumptions = reinforcedConcreteAssumptions(savedInputs);
    updateReinforcedConcreteResult(rc, lang);
    return rc;
  }

  // ---------- Conversion modal (opened from a calculator row's Quantity field) ----------
  function buildShadingThicknessCard(row, material) {
    const card = el(`<div class="card conv-card" data-row-id="${row.id}">
      <h3>${t("thermalThickness")}</h3>
      <div class="conv-fields">
        <label>${t("thermalThickness")} (m)<input type="number" min="0" step="any" required
          data-shading-thickness="${row.id}" value="${physicalThickness(row,material) ?? ""}"
          aria-label="${t("thermalThickness")} (m)" /></label>
        ${!["kg","m3"].includes(material.unit) && !(window.thermal.number(material.defaultThickness) > 0)
          ? `<label>${t("shadingReferenceThickness")} (m)<input type="number" min="0" step="any" required
            data-shading-reference="${row.id}" value="${row.shadingReferenceThickness ?? ""}"
            aria-label="${t("shadingReferenceThickness")} (m)" /></label>` : ""}
      </div>
      <p class="conv-field-fixed">${t("gwpDeclared")}: ${fmt(material.gwpPerDeclaredUnit)} kgCO₂e/${escapeHtml(material.unit)}</p>
      <div class="conv-result">${t("convResult")}: <strong data-shading-quantity></strong> ${escapeHtml(material.unit)} / ${fmt(state.functionalUnitArea,4)} m²
        <br>${t("gwpA1A3")}: <strong data-shading-gwp></strong> kgCO₂e</div>
      <small class="validation-note" data-shading-thickness-error="${row.id}" role="alert" hidden></small>
      <button type="button" class="btn" data-action="apply-shading-thickness" data-row="${row.id}">${t("applyConversionResult")}</button>
    </div>`);
    updateShadingThicknessResult(card, row);
    return card;
  }

  function updateShadingThicknessResult(card, row, error = null) {
    const thickness = $("[data-shading-thickness]", card);
    const reference = $("[data-shading-reference]", card);
    if (!(thickness.valueAsNumber > 0)) error = "thermalThicknessInvalid";
    else if (reference && !(reference.valueAsNumber > 0)) error = "shadingThicknessReferenceRequired";
    const derived = rowDerived(row);
    error = error || derived.error;
    $("[data-shading-quantity]", card).textContent = error ? "-" : fmt(derived.quantity,4);
    $("[data-shading-gwp]", card).textContent = error ? "-" : fmt(derived.gwpA1A3);
    const note = $("[data-shading-thickness-error]", card);
    note.hidden = !error;
    note.textContent = error ? t(error) : "";
    $("[data-action='apply-shading-thickness']", card).disabled = !!error || !Number.isFinite(derived.quantity);
  }

  function renderConversionModal() {
    const existing = $("#conv-modal-overlay");
    if (existing) {
      const rowId = $("[data-row-id]", existing)?.dataset.rowId;
      existing.remove();
      if (state.convModalRowId == null && rowId) $(`[data-action="open-conv-modal"][data-row="${rowId}"]`)?.focus();
    }
    if (state.convModalRowId == null) return;

    const row = state.rows.find((r) => r.id === state.convModalRowId);
    if (!row) {
      state.convModalRowId = null;
      return;
    }
    const material = window.calc.findMaterial(state.materials, row.material, row.country, row);
    if (material?.unit === "m2" && !hasThicknessScaling(material)) {
      state.convModalRowId = null;
      state.calculatorNotice = "quantityM2Fixed";
      updateWarningsDisplay();
      return;
    }
    const lang = window.i18n.getLang();
    const convNumbers = material ? material.conversionNumbers || [] : [];
    const isReinforcedConcrete = material && /reinforced/i.test(material.material) && material.unit === "m2";

    const overlay = el(`
      <div class="modal-overlay" id="conv-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="conv-modal-title">
        <div class="modal card">
          <div class="modal-header">
            <h3 id="conv-modal-title">${t("convModalTitle")}${material ? " — " + escapeHtml(material.material) : ""}</h3>
            <button type="button" class="btn-icon" data-action="close-conv-modal" title="${t("convClose")}">✕</button>
          </div>
          <div class="modal-body">
            <p class="hint-text">${t("convModalIntro")}</p>
            <div class="conv-grid" id="conv-modal-grid"></div>
          </div>
        </div>
      </div>
    `);

    const grid = $("#conv-modal-grid", overlay);
    const hasThicknessConversion = convNumbers.some((id) => {
      const def = CONVERSION_DEFS.find((item) => item.id === id);
      return def && def.workbook.unit === material?.unit && def.fields.some((field) => field.key === "thickness");
    });
    if (hasThicknessScaling(material) && !hasThicknessConversion) {
      grid.appendChild(buildShadingThicknessCard(row,material));
    } else if (convNumbers.length === 0 && !isReinforcedConcrete) {
      grid.appendChild(el(`
        <div class="card conv-card">
          <h3>${t("convModalNoneTitle")}</h3>
          <p class="hint-text">${t("convModalNone")}</p>
        </div>
      `));
    } else {
      for (const num of convNumbers) {
        const def = CONVERSION_DEFS.find((d) => d.id === num);
        if (def) grid.appendChild(buildConversionCard(def, lang, row));
      }
      if (isReinforcedConcrete) grid.appendChild(buildReinforcedConcreteCard(lang, row));
    }

    document.body.appendChild(overlay);
    ($("input", $(".modal-body", overlay)) || $("[data-action='close-conv-modal']", overlay))?.focus();
  }

  // ---------- Assumption modal (opened from a material's "?" icon in the database tab) ----------
  function renderAssumptionModal() {
    const existing = $("#assumption-modal-overlay");
    if (existing) existing.remove();
    if (state.assumptionModalIndex == null) return;

    const m = state.materials[state.assumptionModalIndex];
    if (!m) {
      state.assumptionModalIndex = null;
      return;
    }

    const overlay = el(`
      <div class="modal-overlay" id="assumption-modal-overlay">
        <div class="modal card">
          <div class="modal-header">
            <h3>${t("assumptionModalTitle")} — ${m.material}</h3>
            <button type="button" class="btn-icon" data-action="close-assumption-modal" title="${t("convClose")}">✕</button>
          </div>
          <div class="modal-body">
            <p>${assumptionText(m) || t("assumptionModalNone")}</p>
          </div>
        </div>
      </div>
    `);
    document.body.appendChild(overlay);
  }

  // ---------- Info modal (full material record, opened from the "ℹ" icon in the database tab) ----------
  function renderInfoModal() {
    const existing = $("#info-modal-overlay");
    if (existing) existing.remove();
    if (state.infoModalIndex == null) return;

    const m = state.materials[state.infoModalIndex];
    if (!m) {
      state.infoModalIndex = null;
      return;
    }

    const rows = [
      ...MATERIAL_COLUMNS.map(([key, label]) => [label, typeof m[key] === "number" ? fmt(m[key]) : m[key] ?? "-"]),
      [t("dbFieldConversion"), (m.conversionNumbers || []).join(", ") || "-"],
    ];

    const overlay = el(`
      <div class="modal-overlay" id="info-modal-overlay">
        <div class="modal card">
          <div class="modal-header">
            <h3>${m.material}</h3>
            <button type="button" class="btn-icon" data-action="close-info-modal" title="${t("convClose")}">✕</button>
          </div>
          <div class="modal-body">
            <dl class="info-list">
              ${rows.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join("")}
            </dl>
          </div>
        </div>
      </div>
    `);
    document.body.appendChild(overlay);
  }

  function readConvFields(card) {
    const values = {};
    $all("[data-conv-field]", card).forEach((input) => {
      values[input.dataset.convField] = parseFloat(input.value);
    });
    return values;
  }

  function updateConversionResult(card, def) {
    const values = readConvFields(card);
    const row = state.rows.find((item) => item.id === Number(card.dataset.rowId));
    const material = row && window.calc.findMaterial(state.materials, row.material, row.country, row);
    for (const field of def.fixedFields || []) {
      values[field.key] = field.sourceConversionId && row
        ? conversionValueForRow(field.sourceConversionId, row)
        : field.savedInput && row ? row.conversionInputs?.[def.id]?.[field.key] ?? field.value : field.value;
      if (def.id === 3 && field.key === "density" && isSlattedShading(material)) {
        values.density = conversionValuesForRow(def, row).density;
      }
      if (def.id === 9 && field.key === "kgPerM2Panel" && isSlattedShading(material)) {
        values.kgPerM2Panel = conversionValuesForRow(def,row).kgPerM2Panel;
      }
      const fixedValue = $(`[data-fixed-field="${field.key}"]`, card);
      if (fixedValue) fixedValue.textContent = fmt(values[field.key], 4);
    }
    const lang = window.i18n.getLang();
    const assumptions = [`Base: ${fmt(state.functionalUnitArea, 4)} m²`];
    if (material && ["m2", "m3"].includes(material.unit) && !def.fields.some((field) => field.key === "density")) {
      assumptions.push(`${lang === "es" ? "Densidad (A4)" : "Density (A4)"}: ${fmt(material.density)} kg/m³`);
    }
    if (material && material.unit === "m2") {
      const thickness = row.thickness ?? material.defaultThickness;
      if (thickness != null && material.density != null) {
        assumptions.push(`${lang === "es" ? "Espesor (A4)" : "Thickness (A4)"}: ${fmt(thickness, 4)} m`);
      } else if (material.massPerUnit != null) {
        assumptions.push(`${lang === "es" ? "Masa por unidad (A4)" : "Mass per unit (A4)"}: ${fmt(material.massPerUnit)} kg/${material.unit}`);
      }
    } else if (material && ["unit", "m"].includes(material.unit) && material.massPerUnit != null) {
      assumptions.push(`${lang === "es" ? "Masa por unidad (A4)" : "Mass per unit (A4)"}: ${fmt(material.massPerUnit)} kg/${material.unit}`);
    }
    if (def.id === 4 || def.id === 6) {
      assumptions.push(`${lang === "es" ? "Área por pieza" : "Area per piece"}: ${fmt(values.length * values.height, 4)} m²`);
    }
    if (def.id === 7) {
      assumptions.push(`${lang === "es" ? "Área de ventana" : "Window area"}: ${fmt(values.windowHeight * values.windowWidth, 4)} m²`);
      assumptions.push(`${lang === "es" ? "Perímetro" : "Perimeter"}: ${fmt(2 * (values.windowHeight + values.windowWidth), 4)} m`);
    }
    $("[data-conv-assumptions]", card).textContent = assumptions.join(" · ");
    const perSquareMetre = def.id === 8 && isSlattedShading(material) ? shadingAreaRatio()
      : validConversionValues(values) ? window.calc.conversions[def.id](values) : null;
    const result = perSquareMetre == null ? null : isSlattedShading(material) && [1, 3].includes(def.id)
      ? rowDerived({ ...row, thickness: values.thickness,
        conversionInputs: { ...row.conversionInputs, [def.id]: values } }).quantity
      : perSquareMetre * state.functionalUnitArea;
    $("[data-result]", card).textContent = result != null && !Number.isNaN(result) ? fmt(result, 4) : "-";
    card._lastResult = result;
    const applyButton = $(`[data-action="apply-conv-result"]`, card);
    if (applyButton) applyButton.disabled = result == null || !Number.isFinite(result);
  }

  function updateReinforcedConcreteResult(card, lang) {
    const row = state.rows.find((item) => item.id === Number(card.dataset.rowId));
    if (row) card._assumptions = reinforcedConcreteAssumptions(row.reinforcedConcreteInputs || {});
    const values = { ...card._assumptions, steelSharePercent: row?.reinforcedConcreteApplied?.steelSharePercent ?? 1.5,
      thickness: parseFloat($("[data-rc-field='thickness']", card).value) };
    for (const key of ["density", "steelGwpPerKg", "concreteGwpPerM2"]) {
      $(`[data-rc-assumption="${key}"]`, card).textContent = fmt(values[key]);
    }
    const r = window.calc.reinforcedConcrete(values);
    const area = state.functionalUnitArea;
    const basis = `${fmt(area, 4)} m²`;
    $("[data-rc-assumptions]", card).textContent = `${lang === "es" ? "Masa de hormigón" : "Concrete mass"}: ${fmt(r.concreteMassPerM2 * area)} kg / ${basis} · ${lang === "es" ? "Acero" : "Steel"}: ${fmt(values.steelSharePercent)}% (${fmt(r.steelMassPerM2 * area)} kg / ${basis})`;
    card._lastResult = r.totalGwpPerM2;
    card._lastInputs = values;
    const applyButton = $(`[data-action="apply-rc-result"]`, card);
    if (applyButton) applyButton.disabled = !Number.isFinite(r.totalGwpPerM2);
    const label = lang === "es" ? "Resultado" : "Result";
    const declaredUnit = card._declaredUnit === "m2" ? "m²" : card._declaredUnit === "m3" ? "m³" : card._declaredUnit;
    $("#rc-result", card).innerHTML = `${label}: <strong>${Number.isFinite(r.totalGwpPerM2) ? fmt(area, 4) : "-"}</strong> ${declaredUnit} / ${basis}`;
  }

  // ---------- Database tab ----------
  const MATERIAL_COLUMNS = [
    ["materialId", "ID"],
    ["layer", "Layer"],
    ["category", "Category"],
    ["materialType", "Material type"],
    ["material", "Material"],
    ["oneClickMaterial", "Material name"],
    ["defaultThickness", "Default Thickness"],
    ["editableThickness", "Editable Thickness?"],
    ["sharePerM2", "% per m2"],
    ["fireReaction", "Euroclass reaction to fire2"],
    ["thermalTransmittance", "Transmittance U [W/m²K]"],
    ["thermalConductivity", "Conductivity λ [W/mK]"],
    ["density", "Density (kg/m3)"],
    ["massPerUnit", "Mass per m2 or unit (kg/m2)"],
    ["unit", "Declared unit"],
    ["gwpPerDeclaredUnit", "GWP (fossil) A1-A3 [KgCO2e/declared unit]"],
    ["biogenicCarbon", "Biogenic carbon (kgCO2e)"],
    ["recycledContent", "Recycled content (%)"],
    ["serviceLife", "Service Life (years)"],
    ["pricePerDeclaredUnit", "Price (source value / unit)"],
    ["rank", "Carbon score"],
    ["country", "Country"],
    ["manufacturer", "Manufacturer"],
    ["epdNumber", "EPD Number / link"],
    ["materialDetails", "Material Details"],
    ["lookupKey", "LookupKey"],
    ["euroclassSource", "Euroclass source"],
    ["comments", "Comments"],
    ["relevantInfo", "Relevant info for conversion"],
    ["windowUValue", "Uw (window) [W/m2K]"],
  ];
  const MATERIAL_FIELDS = MATERIAL_COLUMNS.map(([key]) => key);
  const NUMERIC_MATERIAL_FIELDS = [
    "defaultThickness", "sharePerM2", "thermalConductivity", "density", "massPerUnit",
    "gwpPerDeclaredUnit", "biogenicCarbon", "gwpTotal", "recycledContent", "windowUValue",
    "thermalTransmittance", "serviceLife",
  ];

  function normalizeDatabaseText(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function filteredDatabaseRows() {
    const filters = state.databaseFilters;
    const terms = normalizeDatabaseText(filters.search).split(/\s+/).filter(Boolean);
    const rows = state.materials.map((material, index) => ({ material, index })).filter(({ material }) =>
      (!filters.materialClass || materialClass(material) === filters.materialClass) &&
      ["layer", "category", "materialType", "country"].every((key) =>
        !filters[key] || normalizeDatabaseText(material[key]) === filters[key]) &&
      terms.every((term) => normalizeDatabaseText(MATERIAL_COLUMNS.map(([key]) =>
        `${material[key] ?? ""} ${dataText(material[key])}`).join(" ")).includes(term)));
    if (filters.sort !== "source") {
      const direction = filters.sort === "desc" ? -1 : 1;
      const collator = new Intl.Collator(window.i18n.getLang(), { sensitivity: "base", numeric: true });
      rows.sort((a, b) => direction * collator.compare(dataText(a.material.material), dataText(b.material.material)) || a.index - b.index);
    }
    return rows;
  }

  function databaseFilterOptions(key) {
    const filters = state.databaseFilters;
    const options = new Map();
    for (const material of state.materials) {
      if (["category", "materialType"].includes(key) && filters.layer && normalizeDatabaseText(material.layer) !== filters.layer) continue;
      if (key === "materialType" && filters.category && normalizeDatabaseText(material.category) !== filters.category) continue;
      const value = material[key];
      if (value) options.set(normalizeDatabaseText(value), key === "layer" ? facadeTypeLabel(value) : value);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1], window.i18n.getLang(), { sensitivity: "base" }));
  }

  function updateDatabaseRows(root = document) {
    const tbody = $(".db-table tbody", root);
    if (!tbody) return;
    const rows = filteredDatabaseRows();
    $("#db-results-count", root).textContent = t("dbResults").replace("{count}", rows.length).replace("{total}", state.materials.length);
    tbody.innerHTML = rows.length ? rows.map(({ material: m, index: i }) => `
        <tr>
          ${MATERIAL_COLUMNS.map(([key, label]) => `<td data-column="${key}"><div class="db-cell${key === "category" && m.category ? " category-swatch" : ""}"${key === "category" && m.category ? ` style="--category-color:${window.calc.categoryColor(m.category)}"` : ""} title="${escapeHtml(m[key] ?? "-")}"
            ${["manufacturer","epdNumber","lookupKey","materialId"].includes(key) ? "data-no-translate" : ""}
            ${String(m[key] ?? "").length > 80 ? `tabindex="0" aria-label="${escapeHtml(label)} · ${escapeHtml(m.material)}"` : ""}>${key === "material" ? materialClassIcon(materialClass(m), true) : ""}${escapeHtml(typeof m[key] === "number" ? fmt(m[key])
              : typeof m[key] === "boolean" ? t(m[key] ? "dataYes" : "dataNo") : m[key] ?? "-")}</div></td>`).join("")}
          <td>
            <button class="btn-icon" data-action="show-info" data-index="${i}" title="${t("dbInfoTitle")}">ℹ</button>
            ${m.assumptionNote ? `<button class="btn-icon" data-action="show-assumption" data-index="${i}" title="${t("assumptionModalTitle")}">?</button>` : ""}
            <button class="btn-icon" data-action="db-edit" data-index="${i}" title="${t("dbEdit")}">✎</button>
            <button class="btn-icon" data-action="db-delete" data-index="${i}" title="${t("dbDelete")}">✕</button>
          </td>
        </tr>`).join("") : `<tr><td colspan="${MATERIAL_COLUMNS.length + 1}">${t("dbNoResults")}</td></tr>`;
  }

  function renderDatabaseTab() {
    const container = frag();
    container.appendChild(el(`<section class="db-filter-panel"><div class="db-filters">
      <label>${t("dbSearch")}<input type="search" id="db-search" value="${escapeHtml(state.databaseFilters.search)}" placeholder="${t("dbSearchHint")}"></label>
      ${materialClassFilter("database-material-class", state.databaseFilters.materialClass, true)}
      ${[["layer", "facadeType"], ["category", "category"], ["materialType", "materialType"], ["country", "country"]].map(([key, label]) => `
        <label>${t(label)}<select data-db-filter="${key}">
          <option value="">${t("dbAll")}</option>
          ${databaseFilterOptions(key).map(([value, name]) => `<option value="${escapeHtml(value)}"
            ${state.databaseFilters[key] === value ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
        </select></label>`).join("")}
      <label>${t("dbSort")}<select data-db-filter="sort">
        ${[["source", "dbSourceOrder"], ["asc", "dbAscending"], ["desc", "dbDescending"]].map(([value, label]) =>
          `<option value="${value}" ${state.databaseFilters.sort === value ? "selected" : ""}>${t(label)}</option>`).join("")}
      </select></label>
      <button type="button" class="btn btn-secondary" data-action="db-reset-filters">${t("dbResetFilters")}</button>
    </div><p id="db-results-count" class="hint-text" role="status"></p>
    <p class="hint-text">${t("dbLocalStorageHint")}</p></section>`));

    // Material form is now in a modal, not inline
    if (state.editingMaterialIndex !== null && !state.materialModalOpen) {
      container.appendChild(renderMaterialForm());
    }

    const tableContainer = el(`
      <div style="display: flex; gap: 0.5rem; align-items: flex-start;">
        <button class="btn-icon" data-action="db-add" style="margin-top: 0.5rem; padding: 0.4rem 0.5rem; font-size: 1.2rem; line-height: 1; flex-shrink: 0;" title="${t("dbAdd")}">+</button>
        <div class="table-wrap card db-table-scroll" style="flex: 1; min-width: 0;" tabindex="0" role="region" aria-label="${t("tabDatabase")}">
          <table class="db-table">
            <colgroup>${MATERIAL_COLUMNS.map(([key]) => `<col${["oneClickMaterial","materialDetails","comments","euroclassSource"].includes(key) ? ' class="db-column-wide"' : ""}>`).join("")}<col></colgroup>
            <thead>
              <tr>
                ${MATERIAL_COLUMNS.map(([key, label]) => `<th data-column="${key}">${escapeHtml(label)}</th>`).join("")}<th></th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
    `);
    container.appendChild(tableContainer);
    updateDatabaseRows(container);
    return container;
  }

  const MATERIAL_FORM_GROUPS = [
    ["identity", "dbGroupIdentity", ["materialId", "layer", "category", "materialType", "material", "oneClickMaterial", "manufacturer", "materialDetails", "comments"]],
    ["physical", "dbGroupPhysical", ["defaultThickness", "editableThickness", "sharePerM2", "density", "massPerUnit"]],
    ["epd", "dbGroupEpd", ["unit", "gwpPerDeclaredUnit", "biogenicCarbon", "recycledContent", "serviceLife", "pricePerDeclaredUnit", "rank", "country", "epdNumber"]],
    ["thermal", "dbGroupThermal", ["thermalTransmittance", "thermalConductivity", "windowUValue"]],
    ["fire", "dbGroupFire", ["fireReaction", "euroclassSource"]],
    ["conversion", "dbGroupConversion", ["lookupKey", "relevantInfo"]],
  ];

  const MATERIAL_IDENTITY_FIELDS = ["layer", "category", "materialType", "material"];
  const REQUIRED_MATERIAL_FIELDS = [...MATERIAL_IDENTITY_FIELDS, "oneClickMaterial", "editableThickness", "defaultThickness", "unit"];

  function materialIdentityChoices(key, { layer, category, materialType }) {
    if (key === "layer") return uniqueLayers();
    if (key === "category") return categoriesForLayer(layer).filter(Boolean);
    if (key === "materialType") return materialTypesForCategory(layer, category);
    return [...new Set(materialsForSelection({ layer, category, materialType }).map((m) => m.material).filter(Boolean))];
  }

  function materialIdentityOptions(key, choices, value) {
    return `<option value="">${t("dbSelectValue")}</option>` + choices.map((choice) =>
      `<option value="${escapeHtml(choice)}"${choice === value ? " selected" : ""}>${escapeHtml(key === "layer" ? facadeTypeLabel(choice) : choice)}</option>`).join("") +
      `<option value="" data-custom${value && !choices.includes(value) ? " selected" : ""}>${t("dbAddOption")}</option>`;
  }

  function updateMaterialIdentity(form, field, focusCustom) {
    const key = field.dataset.materialChoice || field.dataset.materialCustom;
    const changedIndex = MATERIAL_IDENTITY_FIELDS.indexOf(key);
    const select = form.querySelector(`[data-material-choice="${key}"]`);
    const input = form.querySelector(`[data-material-custom="${key}"]`);
    const custom = select.selectedOptions[0].hasAttribute("data-custom");
    select.name = custom ? "" : key;
    select.required = !custom;
    input.disabled = input.hidden = !custom;
    if (!custom) input.value = "";
    else if (focusCustom) input.focus();

    const values = {};
    for (const [index, name] of MATERIAL_IDENTITY_FIELDS.entries()) {
      const dependent = form.querySelector(`[data-material-choice="${name}"]`);
      const dependentInput = form.querySelector(`[data-material-custom="${name}"]`);
      if (index <= changedIndex) {
        values[name] = (dependentInput.disabled ? dependent : dependentInput).value.trim();
        continue;
      }
      dependent.innerHTML = materialIdentityOptions(name, materialIdentityChoices(name, values), "");
      dependent.name = name;
      dependent.required = true;
      dependent.disabled = !values[MATERIAL_IDENTITY_FIELDS[index - 1]];
      dependentInput.disabled = dependentInput.hidden = true;
      dependentInput.value = "";
      values[name] = "";
    }
    if (key === "category" && values.category && !form.elements.assumptionNote.value.trim()) {
      const suggestion = suggestedAssumptionForCategory(values.category, state.editingMaterialIndex);
      if (suggestion) form.elements.assumptionNote.value = suggestion;
    }
  }

  const MATERIAL_CONVERSION_FORMULAS = {
    en: ["thickness", "1 ÷ area covered by one unit", "density × thickness",
      "1 ÷ (brick length × height)", "steel mass per metre × metres of steel per m²",
      "1 ÷ (block length × height)", "2 × (width + height) ÷ (width × height)",
      "projected slat depth ÷ spacing (sum for both directions)", "panel mass per m² × panel area per m² of façade (no. 8)"],
    es: ["espesor", "1 ÷ superficie cubierta por una unidad", "densidad × espesor",
      "1 ÷ (largo × alto del ladrillo)", "masa de acero por metro × metros de acero por m²",
      "1 ÷ (largo × alto del bloque)", "2 × (ancho + alto) ÷ (ancho × alto)",
      "profundidad proyectada de lama ÷ separación (suma si hay dos direcciones)", "masa de panel por m² × área de panel por m² de fachada (n.º 8)"],
  };

  function openMaterialConversions(form) {
    const dialog = $(".material-conversion-dialog", form);
    const unit = form.elements.unit.value;
    const ids = form.elements.conversionNumbers.value.split(",").map(Number);
    const lang = window.i18n.getLang();
    const matchesUnit = (def) => def.workbook.unit === unit || (def.id === 8 && unit === "kg");
    const defs = [...CONVERSION_DEFS].sort((a,b) => Number(matchesUnit(b)) - Number(matchesUnit(a)));
    $("[data-material-conversion-options]", dialog).innerHTML = defs.map((def) => {
      const declared = { m2:"m²", m3:"m³", unit:t("dbConversionPiece") }[def.workbook.unit] || def.workbook.unit;
      return `<label class="material-conversion-option${matchesUnit(def) ? " material-conversion-match" : ""}">
        <input type="checkbox" value="${def.id}" ${ids.includes(def.id) ? "checked" : ""} />
        <span><strong>${def.title[lang]}</strong><small>${t("dbConversionDeclared")}: ${declared}</small>
          <span>${lang === "es" ? def.resultUnit.replace("units", "ud.") : def.resultUnit} = ${MATERIAL_CONVERSION_FORMULAS[lang][def.id-1]}</span>
          ${def.resultHelp ? `<small>${def.resultHelp[lang]}</small>` : ""}</span></label>`;
    }).join("");
    dialog.showModal();
  }

  function renderMaterialForm() {
    const isNew = state.editingMaterialIndex === -1;
    const m = isNew
      ? { layer: "", category: "", material: "", defaultThickness: "", editableThickness: null, density: "", massPerUnit: "", country: "Spain", unit: "", gwpPerDeclaredUnit: "", oneClickMaterial: "", manufacturer: "", epdNumber: "", materialDetails: "", relevantInfo: "", conversionNumbers: [] }
      : state.materials[state.editingMaterialIndex];

    const form = el(`<form class="material-form" id="material-form"></form>`);
    const labels = Object.fromEntries(MATERIAL_COLUMNS);
    const renderField = (key) => {
      if (MATERIAL_IDENTITY_FIELDS.includes(key)) {
        const choices = materialIdentityChoices(key, m);
        const value = m[key] || "";
        const custom = value && !choices.includes(value);
        const parent = MATERIAL_IDENTITY_FIELDS[MATERIAL_IDENTITY_FIELDS.indexOf(key) - 1];
        return el(`<label><span>${labels[key]} *</span>
          <select data-material-choice="${key}" ${custom ? "" : `name="${key}" required`} ${parent && !m[parent] ? "disabled" : ""}>
            ${materialIdentityOptions(key, choices, value)}</select>
          <input type="text" name="${key}" data-material-custom="${key}" aria-label="${labels[key]}: ${t("dbAddOption")}"
            value="${custom ? escapeHtml(value) : ""}" required ${custom ? "" : "hidden disabled"} />
        </label>`);
      }
      if (key === "editableThickness") {
        return el(`<label>${labels[key]} *<select name="${key}" required>
          <option value="">${t("dbSelectValue")}</option>
          <option value="on"${m[key] === true ? " selected" : ""}>${t("dbYes")}</option>
          <option value="off"${m[key] === false ? " selected" : ""}>${t("dbNo")}</option>
        </select></label>`);
      }
      if (key === "unit") {
        return el(`<label>${labels[key]} *
            <select name="unit" required>
              <option value="">${t("dbSelectValue")}</option>
              ${Array.from(new Set(["kg", "m2", "m3", "unit", "m", m.unit].filter(Boolean))).map((u) => `<option value="${escapeHtml(u)}" ${u === m.unit ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
            </select>
          </label>`);
      }
      const required = REQUIRED_MATERIAL_FIELDS.includes(key);
      const numeric = NUMERIC_MATERIAL_FIELDS.includes(key) && (key === "defaultThickness" && isNew || typeof m[key] !== "string");
      return el(`<label>${labels[key]}${required ? " *" : ""}<input type="${numeric ? "number" : "text"}" step="any" name="${key}" value="${escapeHtml(m[key] ?? "")}" ${required ? "required" : ""} /></label>`);
    };
    const columns = [el('<div class="material-form-column"></div>'), el('<div class="material-form-column"></div>')];
    for (const [index, [group, title, keys]] of MATERIAL_FORM_GROUPS.entries()) {
      const fieldset = el(`<fieldset class="material-group material-group--${group}"><legend>${t(title)}</legend></fieldset>`);
      keys.forEach((key) => fieldset.appendChild(renderField(key)));
      if (group === "conversion") {
        const ids = m.conversionNumbers || [];
        fieldset.appendChild(el(`<div class="form-actions">
          <input type="hidden" name="conversionNumbers" value="${escapeHtml(ids.join(","))}" />
          <button type="button" class="btn btn-secondary" data-action="material-conversion-open" aria-haspopup="dialog">${t("dbChooseConversion")}</button>
          <output aria-live="polite" data-material-conversion-summary>${escapeHtml(ids.join(", ") || t("dbNoConversion"))}</output>
        </div>`));
        fieldset.appendChild(el(`<label class="full-width">${t("dbFieldAssumption")}
          <textarea name="assumptionNote" rows="2">${escapeHtml(assumptionText(m))}</textarea></label>`));
      }
      columns[index % columns.length].appendChild(fieldset);
    }
    form.append(...columns);
    const dialog = el(`<dialog class="material-conversion-dialog modal card" aria-labelledby="material-conversion-title">
      <header class="modal-header"><h3 id="material-conversion-title">${t("dbChooseConversion")}</h3>
        <button type="button" class="btn-icon" data-action="material-conversion-cancel" aria-label="${t("convClose")}">✕</button></header>
      <p class="hint-text">${t("dbConversionPickerHint")}</p>
      <div class="material-conversion-options" data-material-conversion-options></div>
      <div class="form-actions"><button type="button" class="btn" data-action="material-conversion-apply">${t("convApply")}</button></div>
    </dialog>`);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dialog.close();
      }
    });
    form.appendChild(dialog);
    form.appendChild(el(`
      <div class="form-actions">
        <button type="submit" class="btn">${isNew ? t("dbAdd") : t("dbEdit")}</button>
        <button type="button" class="btn btn-secondary" data-action="close-material-modal" aria-label="${t("convClose")}">✕</button>
      </div>
    `));
    return form;
  }

  // ---------- Assumptions tab ----------
  function renderAssumptionsTab() {
    const guide = USER_GUIDE[window.i18n.getLang()];
    const container = frag();
    const overview = guide.overview;
    const overviewIcons = [
      '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 28V8l14-4v24M19 11h8v17M3 28h26M9 10v3m5-4v3m-5 5v3m5-4v3m-3 9v-5m12-8v2m0 4v2"/></svg>',
      MATERIAL_BRICKS,
      '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 4h11l5 5v19H8zM19 4v6h5M12 14h8m-8 5h8m-8 5h6"/></svg>',
    ];
    container.appendChild(el(`<section class="user-guide user-guide--columns">
      <section class="guide-overview">
        <h2>${overview.title}</h2>
        <div class="guide-overview-cards">${overview.cards.map(([title,text], index) => `<article class="card">
          <div class="guide-overview-icon">${overviewIcons[index]}</div>
          <div><h3>${title}</h3><p>${text}</p></div></article>`).join("")}</div>
      </section>
      <figure class="card guide-lifecycle">
          <figcaption><h3>${overview.lifecycleTitle}</h3><p>${overview.lifecycleIntro}</p></figcaption>
          <div class="guide-lifecycle-image">
            <img src="assets/guide-lifecycle.png?v=2" alt="${t("guideLifecycleDiagramAlt")}" width="1037" height="481" />
            <svg viewBox="0 0 1037 481" aria-hidden="true">
              <g fill="#facc15" stroke="#8a6508" stroke-width="1">
                <path d="M221 117h34v32l-17 12-17-12z" />
                <path d="M107 259h34v32l-17 12-17-12z" />
                <path d="M204 213h34v33l-17 12-17-12z" />
              </g>
              <g fill="#29200b" text-anchor="middle" font-size="15" font-weight="700">
                <text x="238" y="142">A1</text><text x="124" y="284">A2</text><text x="221" y="238">A3</text>
              </g>
            </svg>
          </div>
          <ol>${overview.stages.map(([code,label],index) => `<li${index === 0 ? ' class="guide-lifecycle-scope"' : ""}>
            <strong>${code}</strong><span>${label}</span></li>`).join("")}</ol>
          <p>${overview.scope}</p>
      </figure>
      <header class="guide-intro">
        <div><h2>${guide.title}</h2><p>${guide.intro}</p></div>
        <div class="guide-actions"><button type="button" class="btn" data-action="guide-catalogue">${guide.catalogue}</button>
          <button type="button" class="btn btn-secondary" data-action="guide-calculator">${guide.calculator}</button></div>
      </header>
      <div class="guide-workflow">
        ${renderGuideSteps(guide)}
      </div>
      <div class="card guide-key">
        <button type="button" class="btn btn-secondary" data-action="guide-open" data-guide-topic="terms">${guide.terms.title}</button></div>
      ${renderLocalStorageGuide()}
    </section>`));
    return container;
  }

  function renderLocalStorageGuide() {
    const items = [
      ["localStorageGuideMaterials", '<path d="m3 8 9-5 9 5-9 5-9-5zm0 4 9 5 9-5M3 16l9 5 9-5"/>'],
      ["localStorageGuideCatalogue", '<path d="M3 7V5h7l2 2h9v12H3zM3 10h18"/>'],
      ["localStorageGuideDraft", '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8m-8 5h1m3 0h1m3 0h1m-9 4h1m3 0h1m3 0h1"/>'],
    ];
    return `<section class="card guide-storage">
      <h3>${t("localStorageGuideTitle")}</h3>
      <ul>${items.map(([label, icon]) => `<li>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>
        <strong>${t(label)}</strong></li>`).join("")}</ul>
      <div class="guide-storage-details">
        <p><strong>${t("localStorageGuideKept")}</strong> ${t("localStorageGuideReturn")}</p>
        <p><strong>${t("localStorageGuidePrivate")}</strong> ${t("localStorageGuideNotSynced")}</p>
      </div>
      <p class="guide-storage-warning">${t("localStorageGuideWarning")}</p>
    </section>`;
  }

  function renderGuideSteps(guide, prefix = "") {
    return `<div class="guide-steps">${guide.steps.map((step,index) => `<article class="card guide-step">
      ${guideIllustration(index)}<h3><span>${index+1}</span> ${escapeHtml(step.title)}</h3><p>${escapeHtml(step.summary)}</p>
      ${step.checklist ? `<ol class="guide-reference-workflow">${step.checklist.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>` : ""}
      <button type="button" class="btn btn-secondary" data-action="guide-open" data-guide-topic="${prefix}${step.id}">${escapeHtml(guide.more)}</button>
    </article>`).join("")}</div>`;
  }

  function methodologySections(lang) {
    const parts = (lang === "es" ? ASSUMPTIONS_ES : ASSUMPTIONS_EN).split(/<h3>(.*?)<\/h3>/);
    const sections = [{ id:"methodology-intro", title:lang === "es" ? "Objetivo y alcance" : "Purpose and scope", html:parts[0] }];
    for (let index = 1; index < parts.length; index += 2) {
      sections.push({id:`methodology-${(index-1)/2}`, title:parts[index].replace(/&amp;/g,"&"), html:parts[index+1]});
    }
    return sections;
  }

  function renderContributorsTab() {
    const guide = CONTRIBUTOR_GUIDE[window.i18n.getLang()];
    return el(`<section class="user-guide contributor-guide">
      <header class="guide-intro"><h2>${guide.title}</h2><p>${guide.intro}</p></header>
      <ol class="contributor-flow">${guide.flow.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ol>
      ${renderGuideSteps(guide,"contributor-")}
      <section class="card"><h3>${guide.reference}</h3><p>${guide.referenceIntro}</p>
        <div class="contributor-reference">${methodologySections(window.i18n.getLang()).map((section) =>
          `<button type="button" class="btn btn-secondary" data-action="guide-open" data-guide-topic="${section.id}">${escapeHtml(section.title)}</button>`).join("")}</div>
      </section></section>`);
  }

  function guideIllustration(index) {
    const drawings = [
      `<rect x="22" y="12" width="56" height="70" rx="8"/><rect x="100" y="12" width="56" height="70" rx="8"/>
        <path d="M32 30h36M32 44h36M32 58h24M110 30h36M110 44h36M110 58h24"/><path d="m120 72 8 7 18-21" stroke="#00a76f"/>`,
      `<rect x="50" y="12" width="70" height="70" fill="#dbeafe"/><path d="M50 47h70M85 12v70M45 87h80M125 10v75"/>
        <text x="69" y="43" fill="#1d4ed8" stroke="none" font-size="12">1 m²</text><text x="73" y="99" fill="#1d4ed8" stroke="none" font-size="12">1 m</text>`,
      `<path d="m40 30 55-17 42 17-55 18Z" fill="#bfdbfe"/><path d="m40 43 42 18 55-18v12L82 73 40 55Z" fill="#60a5fa"/>
        <path d="m40 67 42 18 55-18v12L82 97 40 79Z" fill="#2563eb"/><path d="M20 20v58m-6-8 6 8 6-8"/>`,
      `<path d="M30 80V22h30v58M75 80V40h30v40M120 80V57h30v23" fill="#bfdbfe"/>
        <path d="m45 13 40 18 48 14m-12-2 12 2-3-12" stroke="#00a76f"/><path d="M22 84h139"/>`,
      `<path d="M22 31h52l12 12h70v44H22Z" fill="#dbeafe"/><path d="M22 31V18h53l13 13"/>
        <path d="M72 57h35M89 46v31" stroke="#00a76f"/>`,
      `<path d="M24 80V20h22v60M60 80V45h22v35M110 80V32h22v48M146 80V58h22v22" fill="#60a5fa"/>
        <path d="M18 85h158"/><path d="m58 20 12 12 22-24" stroke="#00a76f"/>`,
      `<rect x="22" y="12" width="50" height="28" rx="5"/><rect x="108" y="64" width="50" height="28" rx="5"/>
        <path d="M47 40v38h61M72 26h61v38m-7-8 7 8 7-8"/>`,
      `<rect x="40" y="12" width="100" height="80" rx="8"/><path d="m55 36 7 7 13-16m-20 34 7 7 13-16" stroke="#00a76f"/>
        <path d="M90 36h32M90 61h32M55 80h67"/>`,
    ];
    return `<svg class="guide-illustration" viewBox="0 0 180 104" aria-hidden="true" fill="none" stroke="#1d4ed8" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round">${drawings[index]}</svg>`;
  }

  function closeGuideModal() {
    const topic = state.guideTopic;
    state.guideTopic = null;
    $("#guide-modal-overlay")?.remove();
    $(`[data-guide-topic="${topic}"]`)?.focus();
  }

  function renderGuideModal() {
    $("#guide-modal-overlay")?.remove();
    if (state.guideTopic == null) return;
    const lang = window.i18n.getLang();
    const guide = USER_GUIDE[lang];
    const topic = state.guideTopic.startsWith("methodology-") ? methodologySections(lang).find((section) => section.id === state.guideTopic)
      : state.guideTopic.startsWith("contributor-") ? CONTRIBUTOR_GUIDE[lang].steps.find((step) => `contributor-${step.id}` === state.guideTopic)
      : state.guideTopic === "terms" ? guide.terms : guide.steps.find((step) => step.id === state.guideTopic);
    if (!topic) throw new Error("Unknown guide topic");
    const overlay = el(`<div class="modal-overlay" id="guide-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="guide-modal-title">
      <section class="modal card guide-modal"><div class="modal-header"><h3 id="guide-modal-title">${escapeHtml(topic.title)}</h3>
        <button type="button" class="btn-icon" data-action="guide-close" aria-label="${t("convClose")}">✕</button></div>
        <div class="modal-body prose">${topic.html ?? `<ul>${topic.details.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>`}</div></section></div>`);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closeGuideModal(); });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeGuideModal(); }
      if (event.key === "Tab") {
        const controls = [...overlay.querySelectorAll("button,a[href],input,select,textarea")];
        const first = controls[0], last = controls[controls.length-1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    document.body.appendChild(overlay);
    $("[data-action='guide-close']",overlay).focus();
  }

  const USER_GUIDE = {
    en: {
      title:"Your first façade comparison", intro:"Choose a façade, adjust its layers and compare the results. No life-cycle assessment experience needed.",
      catalogue:"Choose from the catalogue", calculator:"Open the calculator", more:"Show me how",
      overview:{
        title:"Why look at façade carbon early?",
        cards:[
          ["Early design matters","The façade can be a major source of embodied carbon. It is easier to reduce it while the design and material choices are still open."],
          ["Find where changes matter most","See which materials contribute most, then compare alternatives. Explore less familiar options, including bio-based materials."],
          ["From EPDs to the web","Environmental Product Declarations (EPDs) from databases were compiled in Excel. The data and calculation rules were then brought into VS Code to build this web tool."],
        ],
        lifecycleTitle:"What is a life-cycle assessment (LCA)?",
        lifecycleIntro:"An LCA tracks environmental impacts from raw material extraction to end of life.",
        stages:[["A1–A3","Raw materials, transport to the factory and manufacturing"],["A4–A5","Transport to site and construction"],["B1–B7","Use, maintenance and operating energy and water"],["C1–C4","Demolition, transport, waste processing and disposal"],["D","Potential benefits and loads beyond the life cycle"]],
        scope:"This calculator compares embodied carbon for A1–A3 only: it is not a full life-cycle assessment.",
      },
      steps:[
        {id:"start",title:"Evaluate a reference first",summary:"Create and evaluate a reference solution first, then compare your alternatives against it.",checklist:[
          "Create and save a reference façade.",
          "Evaluate it in Compare solutions to identify the materials with the largest carbon contributions.",
          "Create copies for your iterations. Focus changes on those materials, not negligible contributions."],details:[
          "The catalogue contains preset façades and your personal solutions. Open a card to load its layers into the calculator.",
          "Save and evaluate a reference option before making changes. Create copies for each iteration so you can measure the reduction against the same starting point."]},
        {id:"area",title:"Set the façade area",summary:"Keep 1 m² for comparison. Enter the real area and the opaque/glass shares.",details:[
          "The functional unit is the amount of façade used as a common measuring basis. Keep it at 1 m² to compare options easily.",
          "Total façade area is the façade size you want to analyse for the project. Example: insulation at 10 kgCO₂e/m² across 100 m² gives 1,000 kgCO₂e of insulation in total.",
          "Opaque and transparent shares must add to 100%. Shading is independent: it can overlap either part of the façade."]},
        {id:"layers",title:"Adjust the materials",summary:"Choose materials from interior to exterior. Convert their EPD units to a common m² basis.",details:[
          "Choose Layer → Category → Material type → Material in each row. Each selection narrows the next list.",
          "Keep layers in their real order: interior at the top and exterior at the bottom so they display correctly in the axonometry.",
          "An EPD (environmental product declaration) provides a product's environmental data. Depending on the material and assessment, it may use kg, m³, m² or units of product.",
          "Conversions use inputs such as thickness and density to express these data per m², so the layers can be added and compared on the same basis."]},
        {id:"review",title:"Read the results",summary:"Start with the three largest GWP contributions: focus carbon-reduction iterations on the materials that matter most.",details:[
          "Fossil GWP A1–A3 measures climate impact from raw-material supply, transport to the factory and manufacturing. It does not include transport to site, installation, building use or end-of-life.",
          "The GWP contribution (%) column marks the three largest positive contributions. Improve these materials first rather than spending iterations on negligible contributions.",
          "You can also view thermal transmittance, prices and reaction to fire. These use approximate data to support initial design, not final verification or certification."]},
        {id:"save",title:"Save your option",summary:"Save to the catalogue. Personal solutions can be updated without making another copy.",details:[
          "Use Add to catalogue to save a new solution.",
          "Save as creates a separate copy and opens a dialog to choose its name.",
          "Solutions are stored in this browser. Download a JSON backup before changing browser/profile, clearing site data or sharing your work."]},
        {id:"compare",title:"Compare like for like",summary:"Select catalogue cards for comparison. Use values or % against a reference.",details:[
          "Use each catalogue card's comparison button, then open Compare solutions. Use the same façade purpose, areas and performance requirements for a fair comparison."]},
      ],
      terms:{title:"Key concepts",details:[
        "LCA (life-cycle assessment) considers impacts across a product's life. This tool focuses on material production, not a complete building LCA.",
        "EPD (environmental product declaration) is a product's environmental data sheet. Its values refer to a declared amount, such as 1 kg, 1 m³ or 1 m².",
        "Declared unit: the unit used by that data sheet. Functional unit: the façade area used here to compare your solutions. They are not always the same.",
        "The conversion helper connects these units using thickness, density or another required input. For example, 1 m² at 0.10 m thickness contains 0.10 m³ of material."]},
    },
    es: {
      title:"Tu primera comparación de fachadas", intro:"Elige una fachada, ajusta sus capas y compara los resultados. No necesitas experiencia en análisis de ciclo de vida.",
      catalogue:"Elegir en el catálogo", calculator:"Abrir la calculadora", more:"Cómo hacerlo",
      overview:{
        title:"Por qué mirar el carbono de la fachada desde el inicio",
        cards:[
          ["Las primeras decisiones cuentan","La fachada puede ser una de las mayores fuentes de carbono incorporado. Es más fácil reducirlo cuando el diseño y los materiales aún se pueden cambiar."],
          ["Céntrate en los materiales que más aportan","Identifica las capas con mayor impacto y compara alternativas. Explora también materiales menos conocidos, como los de origen biológico."],
          ["De las DAP a la web","Se recopilaron declaraciones ambientales de producto (DAP o EPD) de distintas bases de datos en Excel. Después, se trasladaron los datos y las reglas de cálculo a VS Code para construir esta web."],
        ],
        lifecycleTitle:"¿Qué es un análisis de ciclo de vida (ACV)?",
        lifecycleIntro:"Un ACV estudia los impactos ambientales desde la extracción de materias primas hasta el fin de vida.",
        stages:[["A1–A3","Materias primas, transporte a fábrica y fabricación"],["A4–A5","Transporte a obra y construcción"],["B1–B7","Uso, mantenimiento, consumo de energía y agua"],["C1–C4","Demolición, transporte, tratamiento y eliminación de residuos"],["D","Posibles beneficios y cargas más allá del ciclo de vida"]],
        scope:"Esta calculadora compara el carbono incorporado de A1–A3. No realiza un análisis de ciclo de vida completo.",
      },
      steps:[
        {id:"start",title:"Evalúa primero una referencia",summary:"Crea y evalúa primero una solución de referencia; después compara las alternativas con ella.",checklist:[
          "Crea y guarda una fachada de referencia.",
          "Evalúala en Comparar soluciones para identificar los materiales que más contribuyen al carbono.",
          "Crea copias para las iteraciones. Centra los cambios en esos materiales, no en aportaciones insignificantes."],details:[
          "El catálogo contiene fachadas predeterminadas y tus soluciones personales. Abre una tarjeta para cargar sus capas en la calculadora.",
          "Guarda y evalúa una opción de referencia antes de hacer cambios. Crea copias para cada iteración y mide la reducción respecto al mismo punto de partida."]},
        {id:"area",title:"Define el área de fachada",summary:"Mantén 1 m² para comparar. Introduce el área real y el reparto opaco/vidrio.",details:[
          "La unidad funcional es la cantidad de fachada que sirve como base común de medida. Mantén 1 m² para comparar opciones fácilmente.",
          "El área total de fachada es el tamaño de fachada que se quiera analizar según el proyecto. Ejemplo: 10 kgCO₂e/m² de aislamiento en 100 m² equivalen a 1.000 kgCO₂e de aislamiento en total.",
          "Los porcentajes opaco y transparente deben sumar 100%. El sombreamiento es independiente: puede superponerse a ambas partes de la fachada."]},
        {id:"layers",title:"Ajusta los materiales",summary:"Elige materiales de interior a exterior. Convierte las unidades de sus EPD a una base común en m².",details:[
          "Selecciona Capa → Categoría → Tipo de material → Material en cada fila. Cada elección limita las opciones de la siguiente lista.",
          "Mantén las capas en su orden real: interior arriba y exterior abajo para que se visualice correctamente en la axonometría.",
          "Una EPD o DAP (declaración ambiental de producto) recoge los datos ambientales de un producto. Según el material y el análisis, puede expresarlos por kg, m³, m² o unidad de producto.",
          "Por eso se usan conversiones con datos como el espesor y la densidad: permiten pasar los resultados a m² para sumar y comparar las capas sobre una misma base."]},
        {id:"review",title:"Lee los resultados",summary:"Empieza por las tres mayores contribuciones de GWP: centra las iteraciones de reducción en los materiales que más impactan.",details:[
          "El GWP fósil A1–A3 mide el impacto climático del suministro de materias primas, su transporte hasta la fábrica y la fabricación. No incluye transporte a obra, instalación, uso del edificio ni fin de vida.",
          "La columna Contribución de GWP (%) marca las tres mayores contribuciones positivas. Prioriza mejorar esos materiales en lugar de dedicar iteraciones a aportaciones insignificantes.",
          "También puedes ver resultados de transmitancia, precios y reacción al fuego. Se basan en datos aproximados y sirven para un diseño inicial, no para una comprobación definitiva ni una certificación."]},
        {id:"save",title:"Guarda tu opción",summary:"Guárdala en el catálogo. Las soluciones personales se pueden actualizar sin duplicarlas.",details:[
          "Usa Añadir al catálogo para guardar una solución nueva.",
          "Guardar como crea una copia independiente y abre un modal para elegir su nombre.",
          "Las soluciones se guardan en este navegador. Descarga una copia JSON antes de cambiar de navegador/perfil, borrar datos del sitio o compartir tu trabajo."]},
        {id:"compare",title:"Compara opciones equivalentes",summary:"Selecciona tarjetas del catálogo. Usa valores o % respecto a una referencia.",details:[
          "Usa el botón de comparación de cada tarjeta y abre Comparar soluciones. Compara fachadas con el mismo uso, áreas y prestaciones requeridas."]},
      ],
      terms:{title:"Conceptos clave",details:[
        "ACV (análisis de ciclo de vida) considera impactos durante la vida de un producto. Esta herramienta se centra en la producción de materiales, no en un ACV completo del edificio.",
        "EPD o DAP (declaración ambiental de producto) es la ficha de datos ambientales de un producto. Sus valores corresponden a una cantidad declarada, como 1 kg, 1 m³ o 1 m².",
        "Unidad declarada: la unidad de esa ficha. Unidad funcional: el área de fachada usada aquí para comparar soluciones. No siempre son la misma.",
        "La ayuda de conversión conecta ambas unidades mediante espesor, densidad u otro dato necesario. Por ejemplo, 1 m² con 0,10 m de espesor contiene 0,10 m³ de material."]},
    },
  };

  const CONTRIBUTOR_GUIDE = {
    en: {
      title:"Build the next version", intro:"A step-by-step map of the tool: follow the data from Excel to the results, understand the assumptions, then validate your changes.",
      more:"Explore this step", flow:["Source data","Quantities","Calculations","Display","Validation"],
      reference:"Detailed technical reference", referenceIntro:"Open a topic for the complete methodology, specific rules and modelling assumptions.",
      steps:[
        {id:"architecture",title:"Understand the architecture",summary:"Separate source data, calculation engines, interface and visualisation.",details:[
          "index.html loads a static application: no server-side database or build step is required. Use a local HTTP server, for example python -m http.server 8000 --bind 127.0.0.1; do not open it directly as a file.",
          "app.js owns the current solution, selections, quantity resolution and rendering. calc.js contains reusable calculation functions; thermal.js is the thermal engine and thermal-ui.js presents its results.",
          "facade-view.js renders the schematic geometry. i18n.js translates interface labels; data-i18n.js translates displayed material descriptions without changing source records, identifiers or personal names.",
          "Follow one material from data/materials.json through rowDerived and grandTotals before changing a rule. Catalogue and comparison results must continue to use the same calculation path."]},
        {id:"data",title:"Import and validate the data",summary:"Excel is the source; JSON feeds the web application.",details:[
          "tools/extract_from_xlsx.py reads the Lists sheet by column headers. tools/extract_catalogue_from_xlsx.py imports preset assemblies separately. Read each script's arguments before importing another workbook.",
          "The web database saves additions, edits and removals in this browser only. To publish changes for everyone, update the versioned data/materials.json in the project and publish the site.",
          "Keep source identities, EPD factors, declared units, reference thicknesses and missing values intact. Application overrides, the ventilated air gap and explicit EPD/PDF links must survive reimport.",
          "Layer → Category → Material type → Material forms the dependent selection chain. Country comes from the chosen record; it is not an independent selector. tools/link_epds.py links PDFs by EPD identifier and rejects ambiguous matches.",
          "Check the workbook against tools/test_database_import.py. Verify ordinary and purple-cell prices, units, service life and PDF references; do not validate an import only by its material count."]},
        {id:"quantities",title:"Resolve units and quantities",summary:"Convert each declared unit once, using the shared physical inputs.",details:[
          "The functional area is the calculation basis, normally 1 m². The project façade area is separate. calc.js contains the nine conversion rules: thickness, density, piece size, frame perimeter and shading geometry.",
          "A manual quantity, including zero, takes precedence; clearing it restores the compatible automatic conversion. Automatic quantities scale once with functional area. Missing or incompatible inputs must remain explicit errors, not guessed quantities.",
          "For m² products, use the functional area. Only thickness-editable products apply selected/reference thickness to their factor; m³ and kg quantities already incorporate thickness through their conversion. Do not apply thickness twice.",
          "Shading slats use Σ(depth/spacing) for the active directions, across the full façade area; continuous shading uses its coverage share. Perforations apply the solid fraction once. Rotation does not change material quantity; substructure is not multiplied by the slat ratio."]},
        {id:"carbon-price",title:"Calculate carbon and cost",summary:"Apply factors, normalise and weight by the façade area served.",details:[
          "Start with declared quantity × EPD factor, including only applicable thickness and solid-fraction adjustments. Divide by functional area to obtain the layer intensity. Weight it by its opaque, transparent or shading area to obtain project GWP; divide project GWP by total façade area for the façade intensity.",
          "Opaque + transparent shares total 100%. Shading is independent and can overlap them. A sole opaque or transparent type occupies 100%; adding the second starts at 50/50. Exclude absent or zero-area types.",
          "The scope is production A1–A3, not A4 or whole life. Fossil and biogenic factors use the same quantities. The combined indicator is their signed sum, not an end-of-life prediction. Missing required factors prevent a complete combined result.",
          "Prices use the same physical quantities but their own price units and conversion factors. Purple cells retain source price/unit in the breakdown, while the total still uses €/m². Missing prices produce a visibly partial subtotal; the air gap has no purchase cost. Service life does not add replacements.",
          "Carbon-score alternatives follow the workbook classification and product-use groups, not raw EPD factors with different units. Glazing warns only at Very high; other products at High/Very high. Compare converted kgCO₂e/m² and verify technical equivalence separately."]},
        {id:"performance",title:"Understand performance screening",summary:"Thermal and fire outputs support initial design, not certification.",details:[
          "Opaque U = 1/(Rsi + Σ(thickness/λ) + Rse), with 0.13 and 0.04 m²K/W for a vertical wall. Read layers inside to outside. A well-ventilated air gap excludes itself and all outer layers from thermal resistance, using Rse = Rsi at the boundary; those products still count towards carbon and cost.",
          "Missing conductivity or thickness omits that layer and marks the thermal result incomplete. Glazing uses declared Uw where available, otherwise Ug; Ug alone excludes frames. Multiple distinct glazing products block the opening calculation. Shade is not part of area-weighted whole-façade U.",
          "Thermal thickness and carbon/helper thickness are shared. CTE location, altitude and climate zone come from the map lookup; DB-HE1 wall/window limits are checked separately, not against whole-building K compliance. Location services receive coordinates, not material selections.",
          "Fire screening reports declared product euroclasses, not an assembly classification. ETICS uses the outer finish; ventilated façades use the layer immediately inside the cavity. Better adjacent classes do not prove protection. Cavity barriers and complete-system tests remain separate requirements."]},
        {id:"geometry",title:"Keep geometry schematic",summary:"The axonometry illustrates inputs; it is not a quantity take-off model.",details:[
          "facade-view.js follows calculator row order and shared thickness, with sample and full-area views. Viewer dimensions, zoom, separation and decorative joints must not modify carbon, cost or U.",
          "Openings approximately preserve the transparent share. Repeated 1 m windows, simplified frames, panel joints and substructure rails are display conventions, not detailed construction geometry.",
          "Slats include both façade edges: the schematic count is ceil(span/spacing) + 1, capped at 64 per direction, with spacing adjusted to fit. This does not change the D/S carbon calculation. Continuous shading is approximately trimmed around openings. Thin or unknown layers can be enlarged visually for readability.",
          "Test geometry with tools/test-facade-view.cjs, then inspect different shares, layer orders and façade dimensions in the browser. Confirm unchanged numerical outputs after changing only the view."]},
        {id:"catalogue",title:"Preserve solutions and comparisons",summary:"Saved compositions are recalculated with the current material database.",details:[
          "Personal catalogue entries and folders live in localStorage for the current origin/browser. JSON export is the portable backup; non-empty folders travel with their solutions. Import adds entries and skips repeated copies instead of deleting existing work.",
          "Loading an unlocked personal solution enables updating the same ID, name and folder. Presets and locked records remain protected. Renaming a folder updates memberships; deleting it moves its solutions to Unfiled. Surface storage errors and do not claim a save succeeded after a failed write.",
          "catalogueMetrics and comparison evaluation reuse the calculator's quantity, area and thermal rules without loading another solution into the working calculator. Preserve manual ordering per sort criterion.",
          "Percentage change = (option − reference)/|reference| × 100; zero or unavailable references have no percentage. Pie geometry uses absolute contributions but its total is signed net GWP. Match layers by Category with exact-product reservation and mortar/render preference; compare only whole-façade U."]},
        {id:"validation",title:"Validate and publish a change",summary:"Protect existing calculations, saved data and both languages.",details:[
          "Before editing, identify the affected rule and a numerical example with a known result. Add a focused regression case in the existing test module; include missing data, zero values and unit boundaries when relevant.",
          "Run the smallest relevant Node tests, for example node --test tools\\test-database.cjs tools\\test-functional-unit.cjs for quantities, tools\\test-thermal.cjs for U, and tools\\test-catalogue.cjs tools\\test-comparison.cjs for saved solutions. Workbook imports also need the Python source-cell tests.",
          "Check both languages, dependent selections, live updates and modals in the browser. Resize the calculator: panels must grow on wide screens and reflow on smaller ones without page overflow. Compare calculator, catalogue and comparison results for the same saved assembly.",
          "Back up personal data before schema changes. Keep old JSON compatible or provide an explicit migration. Update this guide and the cache versions in index.html for modified front-end assets; serve through HTTP and verify reloads."]},
      ],
    },
    es: {
      title:"Construye la siguiente versión", intro:"Un mapa paso a paso de la herramienta: sigue los datos desde Excel hasta los resultados, entiende las suposiciones y valida los cambios.",
      more:"Explorar este paso", flow:["Datos de origen","Cantidades","Cálculos","Visualización","Validación"],
      reference:"Referencia técnica detallada", referenceIntro:"Abre un tema para consultar la metodología completa, las reglas específicas y las suposiciones del modelo.",
      steps:[
        {id:"architecture",title:"Entiende la arquitectura",summary:"Separa datos de origen, motores de cálculo, interfaz y visualización.",details:[
          "index.html carga una aplicación estática: no requiere una base de datos en servidor ni compilación. Usa un servidor HTTP local, por ejemplo python -m http.server 8000 --bind 127.0.0.1; no la abras directamente como archivo.",
          "app.js gestiona la solución actual, selecciones, resolución de cantidades y presentación. calc.js contiene funciones de cálculo reutilizables; thermal.js es el motor térmico y thermal-ui.js presenta sus resultados.",
          "facade-view.js dibuja la geometría esquemática. i18n.js traduce la interfaz; data-i18n.js traduce las descripciones visibles sin alterar los registros originales, identificadores ni nombres personales.",
          "Antes de cambiar una regla, sigue un material desde data/materials.json hasta rowDerived y grandTotals. El catálogo y las comparaciones deben seguir usando el mismo recorrido de cálculo."]},
        {id:"data",title:"Importa y valida los datos",summary:"Excel es el origen; los JSON alimentan la aplicación web.",details:[
          "tools/extract_from_xlsx.py lee la hoja Lists por sus encabezados. tools/extract_catalogue_from_xlsx.py importa por separado las soluciones predeterminadas. Consulta los argumentos de cada script antes de importar otro libro.",
          "La base de datos web guarda las altas, ediciones y eliminaciones solo en este navegador. Para publicar cambios para todos, actualiza el archivo versionado data/materials.json y publica la web.",
          "Conserva las identidades, factores EPD, unidades declaradas, espesores de referencia y datos ausentes. La reimportación debe mantener las excepciones de la aplicación, la cámara ventilada y los enlaces explícitos a EPD/PDF.",
          "Capa → Categoría → Tipo de material → Material forma la cadena de selecciones dependientes. El país procede del registro elegido; no es una selección independiente. tools/link_epds.py enlaza los PDF por identificador EPD y rechaza coincidencias ambiguas.",
          "Contrasta el libro con tools/test_database_import.py. Verifica precios normales y morados, unidades, vida útil y enlaces PDF; no valides una importación solo contando materiales."]},
        {id:"quantities",title:"Resuelve unidades y cantidades",summary:"Convierte cada unidad declarada una sola vez, con los datos físicos compartidos.",details:[
          "El área funcional es la base de cálculo, normalmente 1 m². El área de fachada del proyecto es otra magnitud. calc.js contiene las nueve conversiones: espesor, densidad, tamaño de pieza, perímetro de marco y geometría de sombreamiento.",
          "La cantidad manual, incluido cero, tiene prioridad; al borrarla vuelve la conversión automática compatible. Las cantidades automáticas se escalan una vez por el área funcional. Los datos ausentes o incompatibles deben generar errores explícitos, no cantidades inventadas.",
          "En productos declarados en m² se usa el área funcional. Solo los de espesor editable aplican la relación espesor elegido/de referencia al factor; las cantidades en m³ y kg ya incorporan el espesor mediante su conversión. No lo apliques dos veces.",
          "Las lamas usan Σ(profundidad/separación) para las direcciones activas sobre toda la fachada; el sombreamiento continuo usa su porcentaje de cobertura. Las perforaciones aplican una vez la fracción sólida. El giro no cambia la cantidad; la subestructura no se multiplica por la relación de lamas."]},
        {id:"carbon-price",title:"Calcula carbono y coste",summary:"Aplica factores, normaliza y pondera por el área de fachada servida.",details:[
          "Parte de cantidad declarada × factor EPD, con los ajustes de espesor y fracción sólida que correspondan. Divide por el área funcional para obtener la intensidad de capa. Pondera por su área opaca, transparente o de sombreamiento para obtener el GWP del proyecto; divídelo por el área total para obtener la intensidad de fachada.",
          "Los porcentajes opaco + transparente suman 100%. El sombreamiento es independiente y puede superponerse. Un único tipo opaco o transparente ocupa el 100%; al añadir el segundo se inicia un reparto 50/50. Los tipos ausentes o con área cero se excluyen.",
          "El alcance es producción A1–A3, no A4 ni ciclo de vida completo. Los factores fósil y biogénico usan las mismas cantidades. El indicador combinado es su suma con signo, no una predicción de fin de vida. Si falta un factor necesario no hay resultado combinado completo.",
          "Los precios usan las mismas cantidades físicas, pero sus propias unidades y conversiones. Las celdas moradas conservan precio/unidad original en el desglose, aunque el total se expresa en €/m². Los precios ausentes generan un subtotal identificado como parcial; la cámara no tiene coste de compra. La vida útil no añade reemplazos.",
          "Las alternativas de carbono siguen la clasificación del Excel y grupos de uso, no factores EPD con unidades distintas. El vidrio avisa solo en Muy alto; el resto, en Alto/Muy alto. Se comparan kgCO₂e/m² convertidos; la equivalencia técnica se verifica aparte."]},
        {id:"performance",title:"Entiende las comprobaciones",summary:"Los resultados térmicos y de fuego orientan el diseño inicial; no certifican.",details:[
          "En opaco, U = 1/(Rsi + Σ(espesor/λ) + Rse), con 0,13 y 0,04 m²K/W para un muro vertical. Las capas se leen de interior a exterior. Una cámara bien ventilada excluye su resistencia y la de las capas exteriores, usando Rse = Rsi en ese límite; esos materiales sí siguen contando en carbono y coste.",
          "Si falta conductividad o espesor, se omite esa capa y el cálculo térmico queda incompleto. El vidrio usa Uw declarado si existe; si no, Ug, que no incluye marcos. Varios vidrios distintos bloquean el cálculo del hueco. El sombreamiento no interviene en la U total ponderada por áreas.",
          "El espesor térmico se comparte con carbono y la ayuda de conversión. La ubicación, altitud y zona climática del CTE proceden de la consulta del mapa. Los límites de muro y hueco de DB-HE1 se contrastan por separado; no comprueban la K del edificio. Los servicios de ubicación reciben coordenadas, no materiales.",
          "El fuego muestra euroclases declaradas de productos, no la clasificación de un sistema ensayado. En SATE se usa el acabado exterior; en ventilada, la capa inmediatamente interior a la cámara. Una clase vecina mejor no demuestra protección. Los cortafuegos de cámara y los ensayos del conjunto son requisitos distintos."]},
        {id:"geometry",title:"Mantén la geometría esquemática",summary:"La axonometría ilustra los datos; no es un modelo de mediciones.",details:[
          "facade-view.js sigue el orden de filas y el espesor compartido, en vista de muestra o de área completa. Las dimensiones de vista, zoom, separación y juntas decorativas no deben modificar carbono, coste ni U.",
          "Los huecos conservan aproximadamente el porcentaje transparente. Las ventanas repetidas de 1 m, los marcos simplificados, juntas y perfiles de subestructura son convenciones gráficas, no geometría constructiva detallada.",
          "Las lamas incluyen ambos bordes: el número esquemático es redondeo al alza(dimensión/separación) + 1, con un máximo de 64 por dirección y separación ajustada para encajar. No cambia el cálculo de carbono D/S. El sombreamiento continuo se ajusta aproximadamente a los huecos. Las capas finas o sin espesor conocido pueden ampliarse solo para que se vean.",
          "Prueba la geometría con tools/test-facade-view.cjs y revisa en navegador distintos repartos, órdenes de capas y dimensiones de fachada. Comprueba que cambiar solo la vista no altera los resultados numéricos."]},
        {id:"catalogue",title:"Conserva soluciones y comparaciones",summary:"Las composiciones guardadas se recalculan con la base de materiales actual.",details:[
          "Las soluciones personales y carpetas están en localStorage, en el navegador y dirección actuales. Exportar JSON crea la copia portable; las carpetas no vacías viajan con sus soluciones. La importación añade entradas y omite copias repetidas, sin borrar el trabajo existente.",
          "Cargar una solución personal desbloqueada permite actualizar el mismo ID, nombre y carpeta. Las predeterminadas y bloqueadas se protegen. Renombrar una carpeta actualiza sus miembros; eliminarla los mueve a Soluciones sin carpeta. Notifica errores de almacenamiento y no anuncies un guardado correcto si falla la escritura.",
          "catalogueMetrics y la evaluación de comparaciones reutilizan las reglas de cantidades, áreas y transmitancia sin cargar otra solución en la calculadora de trabajo. Conserva el orden manual de cada criterio de ordenación.",
          "Cambio porcentual = (opción − referencia)/|referencia| × 100; no hay porcentaje si la referencia es cero o no está disponible. Los sectores usan contribuciones absolutas, pero el total es el GWP neto con signo. Empareja capas por Categoría, reservando productos idénticos y priorizando morteros; compara solo la U total de fachada."]},
        {id:"validation",title:"Valida y publica un cambio",summary:"Protege los cálculos existentes, datos guardados y ambos idiomas.",details:[
          "Antes de editar, identifica la regla afectada y un ejemplo numérico con resultado conocido. Añade un caso de regresión concreto al módulo de pruebas existente; contempla datos ausentes, ceros y límites entre unidades cuando corresponda.",
          "Ejecuta las pruebas Node pertinentes: por ejemplo node --test tools\\test-database.cjs tools\\test-functional-unit.cjs para cantidades, tools\\test-thermal.cjs para U y tools\\test-catalogue.cjs tools\\test-comparison.cjs para soluciones guardadas. Las importaciones requieren también las pruebas Python contra las celdas de origen.",
          "Revisa ambos idiomas, desplegables dependientes, actualizaciones y modales en el navegador. Redimensiona la calculadora: los recuadros deben crecer en pantallas amplias y reorganizarse en las pequeñas sin desbordar la página. Contrasta calculadora, catálogo y comparación para la misma composición.",
          "Haz copia de los datos personales antes de cambiar su estructura. Mantén compatible el JSON antiguo o incorpora una migración explícita. Actualiza esta guía y las versiones de caché en index.html al modificar recursos de la interfaz; sirve por HTTP y comprueba las recargas."]},
      ],
    },
  };

  const ASSUMPTIONS_EN = `
    <h2>Methodology</h2>
    <p>This tool is designed to aid early-stage design decisions by giving a quick, transparent estimate of the
    embodied carbon (kgCO₂e/m²) of façade systems. It lets you build different façade compositions and typologies
    to get a visual idea of how material choices impact overall carbon performance.</p>
    <h3>Purpose</h3>
    <ul>
      <li>Enable rapid comparison between façade options</li>
      <li>Support decision-making before detailed specifications are defined</li>
      <li>Give a strong idea of the overall carbon impact of each façade</li>
      <li>Follow standard LCA logic (A1-A3) using simplified inputs</li>
    </ul>
    <h3>Important principles</h3>
    <p>This calculator is intentionally simplified. It is not a detailed LCA tool, but a design aid.</p>
    <ul>
      <li><strong>Early-stage focus</strong> — built for concept and pre-design stages; inputs are based on typical
      assemblies and default material assumptions; results should be used for comparison, not certification or
      final reporting.</li>
      <li><strong>Standardised units</strong> — outputs are normalised to kgCO₂e per functional unit of façade
      (1 m² by default), allowing direct comparison between systems regardless of geometry.</li>
      <li><strong>Typical material assumptions</strong> — to keep the tool fast and usable it relies on typical
      material densities, standard thicknesses, common construction build-ups, and representative EPD/dataset
      values (e.g. One Click LCA). This reduces input complexity and keeps comparisons consistent, at the cost of
      some uncertainty that's acceptable at this stage.</li>
      <li><strong>Simplified geometry</strong> — façade assemblies are calculated per functional unit, not from a
      full building model; elements such as windows, substructure or curtain walls are simplified using proxy
      assumptions.</li>
      <li><strong>Not every element is fully modelled</strong> — secondary elements such as brackets or sealants
      may be simplified, represented indirectly, or excluded where their impact is low.</li>
    </ul>
    <h3>Life cycle stages</h3>
    <p>Embodied carbon is calculated for stages <strong>A1-A3</strong> (raw material supply, transport to factory,
    manufacturing), expressed per <strong>functional
    unit</strong> of façade (1 m² by default, but any reference unit can be used). Results can also be read broken
    down by <strong>facade type</strong> — Opaque, Glazing and Shading — to see how each part contributes to the total.</p>
    <h3>Data sources</h3>
    <ul>
      <li>Primary source: <strong>One Click LCA</strong> (RICS UK baseline dataset) where a specific EPD wasn't available.</li>
      <li>Secondary source: manufacturer <strong>EPDs</strong> (Environmental Product Declarations) in formats such as GlobalEPD, INIES, S-P (Spain), NIES.</li>
      <li>Country/localisation comes from the selected material's EPD and is not an independent selection.</li>
    </ul>
    <h3>Thickness, mass &amp; GWP assumptions</h3>
    <p>The database follows the 29 columns A-AC of <strong>20261123_Façade CO2 Calculator.xlsm</strong>, sheet
    <strong>Lists</strong>, plus the application field Uw. Select Layer, Category, Material type and Material in order.
    Comments and Material Details document the source assumptions; missing values remain blank rather than being estimated.
    Relevant info for conversion remains available in the database; the calculator displays Comments.
    ID is displayed only in the materials database. Catalogue column G supplies shading geometry, coverage
    and perforation; Air gap rows use the application's ventilated cavity. Personal solutions are preserved.
    The conversion helper remains available. GWP A1-A3 uses the fossil value in column Q multiplied by the
    quantity. The calculator displays fossil GWP and biogenic carbon (R) separately in kgCO₂e/m² of layer,
    using the same quantity and thickness conversions; biogenic carbon is not added to fossil totals.
    Each layer's percentage of total fossil GWP is weighted by its façade area share.
    The main results focus on fossil GWP. The separate Biogenic carbon button opens the biogenic intensity,
    project total and signed fossil + biogenic sum, all weighted by façade area.
    Missing factors or invalid quantities prevent this combined result; zero-area layers are excluded.
    This sum uses declared data, not an estimate of end-of-life emissions or a whole-life assessment.
    Glazing uses the declared Transmitance (U) column, separately from conductivity.
    Service life and price are retained as source data and do not alter A1-A3.
    The initial-price card and layer breakdown use the same quantities, thickness/perforation factors and
    façade-area weighting as carbon, but respect the unit written in each price. Cross-unit conversion uses
    declared density, reference thickness or mass per area; a price per m² refers to that reference product thickness.
    Purple source cells keep their original price and unit in the modal while their converted contributions
    are included in the façade total. Missing/invalid prices, unsupported units or unavailable conversions
    are identified and excluded from an explicitly labelled partial subtotal; they are not treated as zero.
    The application air gap has no material purchase cost.
    Service life is shown without inventing numerical values for "same as building".
    This is the initial material cost only; maintenance, replacements and life-cycle costs are not included.
    The % per m2 field and unknown source placeholders are retained as data, not used to invent missing
    catalogue quantities or façade area shares. Import matches column headers rather than fixed positions.</p>
    <h3>Catalogue ordering and comparisons</h3>
    <p>Each catalogue group can be sorted by localized name or fossil/combined GWP per m²; unavailable values
    sort last. Cards can be moved under every sort criterion; each criterion's adjusted order is saved independently.
    Add comparison solutions from catalogue cards. The comparison tab reads selected catalogue compositions without
    loading them into the calculator, using the same quantity, share and thermal functions. Carbon charts use
    kgCO₂e/m² of total façade. Create personal folders with the naming dialog and drag solution handles onto folders to move them;
    non-empty folders travel with JSON exports. Click a solution name to edit it.
    Pie sectors use absolute contributions totaling 100%, with tooltips showing three-decimal kgCO₂e/m²
    and each sector's percentage of that 100%, independently of reference-reduction mode.
    The total beneath each pie is the signed net GWP for the active carbon indicator.
    Hovering a sector highlights its material; percentage bars show the absolute reduction or increase on hover.
    Percentage mode labels compare against the chosen reference, which is listed first in total-GWP bars.
    Layers match by Category, prioritizing mortar/render pairs and preserving exact product matches where possible.
    Layer charts and the axonometry share the same colours by category. Edit palette in the axonometry to customise them.
    Share charts still identify façade types.
    Each comparison chart can be downloaded as a PNG with its labels, active indicator,
    absolute/relative mode and selected reference. Exports use a compact portrait layout, inline bold values
    and the same data, pie sectors and bar scales. Only absolute-value pie exports label sectors with their
    contribution percentage (one decimal); relative-value pie exports leave sectors unlabelled.
    For an unlocked personal solution, Update thumbnail only uses the current axonometry view without saving changes to the composition.
    Save changes overwrites only unlocked personal solutions. Save as always creates a new ID with a chosen name,
    preserving the source solution; presets and locked entries can only be copied.
    Presets cannot be unlocked, renamed or deleted. Deleted personal solutions remain recoverable in
    Recently deleted for 10 days in the same browser; expiry uses the original deletion timestamp.
    Percentage bars use (option − reference) / |reference| × 100; zero or unavailable references have no percentage.
    Missing carbon factors are not zero. Only whole-façade U is compared.</p>
    <h3>Carbon score and alternatives</h3>
    <p>Carbon score retains the workbook's qualitative classification, not a recalculated ranking of raw EPD
    factors. Selecting High or Very high opens a warning; glazing opens it only for Very high.
    One Medium and one Low alternative are shown where available.
    Alternatives share Layer and Category. Paints compare only with paints; mortars/renders compare only
    with mortars/renders. Interior clay, gypsum and other plasters form one group across Material types,
    separate from plasterboard and other boards. The closest product family is preferred within each use group.
    A Very high aluminium sheet can therefore suggest a High recycled aluminium sheet instead of a less similar Medium composite.
    Repeated entries for the same product and EPD are not suggested as alternatives.
    Missing classifications, X and unavailable alternatives are not guessed; Very low remains distinct from Low.
    The source spelling Medum is interpreted as Medium without modifying the stored source text.
    Each alternative shows GWP in kgCO₂e/m² using the calculator's quantity conversions and its default
    thickness and initial inputs, compared with the selected layer's current settings. Reduction is
    (selected − alternative) / selected × 100, requiring a positive selected value. Façade shares and
    project area do not weight this layer comparison. Paired bars share one scale; higher values show an
    increase, and unavailable data are not treated as zero. Applying an alternative uses these same defaults,
    without overwriting previously saved conversion preferences.
    Recommendations are not guarantees of equivalent performance or lower whole-façade GWP: verify quantities,
    thickness, thermal, fire, acoustic, solar and structural requirements. Replacement is always voluntary.</p>
    <h3>EPD PDFs</h3>
    <p>The EPD button beside Add to catalogue lists each selected layer using its Material name.
    PDFs in <code>EPD/</code> are linked by the Excel <strong>EPD Number / link</strong> identifier and PDF filename,
    tolerating differences in spaces, hyphens and underscores. Ambiguous filenames stop linking rather than
    guessing. Run <code>python tools/link_epds.py</code> after adding PDFs; Excel reimport also updates these links.
    No PDF is copied or modified. Layers without a matching PDF display <strong>N/A: consulted 10/2026</strong>.
    Select a material in the modal to preview its PDF or open it in a separate tab.
    Explicit <code>epdPdf</code> references outside this folder, including HTTPS links, are preserved. Euroclass source is shown
    alongside each layer in the reaction-to-fire modal.</p>
    <h3>Reinforced concrete</h3>
    <p>The optional reinforced-concrete helper uses concrete mass = thickness × density and, by default,
    steel mass = 1.5% of concrete mass. Its fallback assumptions are 2400 kg/m³ density, 1.6 kgCO₂e/kg steel
    and 90 kgCO₂e/m² concrete; saved row inputs take precedence. A saved concrete factor per m³ is converted
    using thickness when no per-m² value exists. The helper adds concrete GWP and steel mass × steel factor.
    Applying it stores a row-specific override without changing the source EPD; later thickness edits recalculate
    the applied model. These are preliminary assumptions, not a reinforcement design or universal concrete factors.</p>
    <h3>Scope</h3>
    <p>Transport (A4) is excluded from calculator rows, shares and project totals. Façade shares by type
    continue to weight the A1-A3 results by opaque, transparent and shading area.</p>
    <p>Selected glazing requires a window frame or curtain wall system; selected shading requires a shading substructure.
    Missing supports trigger a general warning and must be added before the calculator shows project carbon totals or saves the solution to the catalogue.
    Thermal results remain preliminary; the main card shows only metrics and layer contributions.
    Initial/reset total façade area is 1 m². The CTE modal places location cards and comparison above the map,
    highlights calculated U and component limits separately, and ends with the weighted-U formula and sources.
    Detailed scope remains in this information section. Nominatim requests are user-initiated, cached per session
    and rate-limited to one per second per browser; multiuser deployment requires a shared rate-limiting proxy
    or another provider. Location services receive coordinates only, not material data.</p>
    <p>Only layer types present in the calculator have area controls. A sole opaque or transparent type
    occupies 100%; with both types, changing either share sets the other to its complement. Adding the
    second type starts at 50/50. Removed types have zero area, and shading remains independent.</p>
    <p>The full-width layer table appends new layers below existing ones. Its Share column is removed;
    project type weighting remains in the results. Below the table, functional area and façade shares are
    grouped on the left, with CO₂, live thermal metrics and fire classes on the right. The warning icon
    beside Add to catalogue shows missing transparent supports and generic/foreign EPD notices. Separate icons beside thermal
    and fire results show their selected warnings. Hidden icon warnings do not disable input validation or CTE result checks.
    CTE map/comparison and fire layer details remain in their respective
    modals. Clear solution resets current layers, areas and thermal location after confirmation, without
    deleting materials, catalogue entries or saved conversion preferences.</p>
    <h3>Catalogue</h3>
    <p>Thumbnail GWP is A1-A3 in kgCO₂e/m² of total façade: the same layer calculations, functional-unit
    scaling and opaque/transparent/shading area weighting as the main calculator, without A4.
    New saved entries retain their layer composition and area shares and are recalculated with the current
    material database. Excel presets appear above manual solutions, grouped into Curtain wall,
    Curtain wall with shading, Ventilated facade and ETICS. Missing functional area defaults to 1 m²;
    missing total area defaults to the functional area. Initial shares are based on the layers:
    100% opaque or transparent, 50/50 for mixed solutions,
    and 100% shading coverage when shading is included. Saved shares and areas take precedence for
    types that are present; absent types are zero and a sole opaque/transparent type occupies 100%. These
    initial values remain editable and are shared by carbon and thermal calculations.
    Entries without calculable quantities or layers, or with invalid saved areas, show an incomplete-data
    warning instead of an assumed GWP. Older entries containing only totals must be saved again from the calculator.
    The workbook catalogue is imported with tools/extract_catalogue_from_xlsx.py; Lists uses
    tools/extract_from_xlsx.py. Long database cells can be scrolled vertically.</p>
    <p>Search the database across all fields, combine Layer/Category/Material type/Country filters and sort
    material names A-Z or Z-A. These controls do not reorder the stored database. Select a catalogue card
    or use Open in calculator to copy its layers and saved area settings into the calculator. Existing work
    is replaced only after confirmation; missing catalogue quantities use compatible automatic defaults and unspecified area
    settings use the same initial values as the catalogue GWP calculation, without a missing-areas warning.</p>
    <p>Blank quantities use the compatible conversion helper result (including saved inputs), scaled once
    by functional area. Except for slatted shading, materials declared in m² use the functional area as quantity, regardless of saved
    quantities or conversion numbers. Their dimensions use database defaults and cannot be edited in either
    calculator, except Shading / Shading and m² materials explicitly marked Editable Thickness
    (including Ceramic panel O_EF_22 and Timber sandwich panel O_ML_09):
    their thickness is editable and scales GWP in proportion to the
    database reference thickness, without changing the declared EPD factor. If missing, an explicit EPD reference
    thickness is required. No manual m² quantity conversion is offered. Other units show a pencil for editable quantities. Manual quantities,
    including zero, take precedence; clearing them restores automatic mode. Physical thickness uses the
    same saved value or material default in the helper and thermal calculation. Valid edits to compatible
    helper dimensions update quantities immediately, including previously applied quantities. Automatic
    editable quantities are indicated by a grey background, without an extra text label; m² quantities remain fixed,
    with an editor trigger for thickness-editable materials. Missing, ambiguous or incompatible
    defaults are flagged, not replaced with an invented quantity. The Excel % per m² column remains informational.
    The database header stays fixed within its scrollable material list.</p>
    <p>Shading has one shared configuration saved with each catalogue solution. Continuous/lattice shading parallel
    to the façade uses the shading area share: suggested coverage is 50% for lattice, 75% for partial continuous shading
    and 100% for a continuous second skin. Slats require depth D and spacing S; conversion 8 gives material area
    D/S per m² of served façade for one set, summed for combined sets.
    This ratio scales m² quantities directly, m³ by material thickness, and kg by thickness
    and material/saved density (conversion 9). Slats use the total façade area without applying the stored continuous
    shading percentage. The percentage control appears only for continuous/lattice shading.
    Horizontal and vertical slats may be combined with independent D, S and inclination angles.
    D is the actual blade width. 0° is the base horizontal/vertical position, with rotation from −90° to +90°.
    Rotation alone does not change carbon. Material area is the sum of D/S for the active directions,
    counted as separate blade sets without subtracting crossings. Legacy projected widths are converted to real
    widths on load to preserve saved quantities. Sliders span 0–5 m in 0.05 m steps and angles in 5° steps.
    Zero dimensions are explicitly invalid. Spacing equal to the displayed façade height places a blade at
    each end, not at the centre; edge blades are schematic and the D/S area ratio remains unchanged.
    Substructure quantities are not multiplied by the slat area ratio. Missing geometry or material data is
    reported explicitly, not replaced with a generic mass. Each Shading / Shading material has an independent
    hole percentage: 0% is solid and 100% leaves no material. GWP and mass are multiplied once by the solid
    fraction, without changing the declared factor or gross quantity. This setting is saved with the solution.</p>
    <h3>Thermal transmittance</h3>
    <p>The schematic façade viewer offers a fixed 1 × 1 m sample for every solution,
    or a full-area view with user-entered height and width calculated as total façade area / height.
    View settings do not change material quantities or CO₂. Thickness labels use metres.
    Repetitions are simplified for very large façades. Slat dimensions and angles can be edited with synchronized
    sliders and numeric fields. All layers, including substructures, glazing and shading, follow calculator row order
    from inside to outside, using shared thickness. The first/top calculator row is the interior;
    the last/bottom row is the exterior. Windows selected with Window frame are an exception to depth stacking:
    glazing and frame share one centered position within the opaque wall thickness, without inserting a gap
    between wall layers. Thin wall assemblies scale the window depth visually to keep it fully embedded.
    Colours identify material categories; the default for shading is burnt orange. Rectangular
    openings conserve the transparent area share, using repeated 1 m windows where dimensions permit,
    with adjusted spacing and sill height. A generic frame occupies 15% of the opening, for display only.
    Slats start at a façade edge, are clipped to its perimeter and use shared geometry and angles;
    combined sets interlock in the same depth band.
    Ceramic lattice uses staggered rectangular openings instead of round mesh holes.
    Continuous/lattice coverage is removed first over the window, then around it, independently of material perforations.
    Each layer follows the previous one; moving calculator rows also moves their geometry.
    Material perforations appear as a dense, regular mesh of small round holes; very high porosities are schematic.
    Opaque substructures use rails at 0.60 m. Continuous shading uses a perimeter frame and approximately
    1 m bays over the covered area only; its project quantity scales with the coverage percentage.
    Continuous shading starts with 100% coverage and 20% holes, both editable.
    Slat supports follow the blades and frame the opaque perimeter, including openings. Oversized blades are drawn
    proportionally smaller in the 1 × 1 m sample only, without changing the calculation. Curtain walls include a 1.50 m glazing grid,
    mullions and brackets for display only. Non-mortar exterior panels have schematic 0.60 m joints.
    Curved insulation patterns appear on cut edges; masonry has generic joints. Thin/unknown thicknesses
    are enlarged for readability. None of these display conventions alters carbon or thermal calculations.
    Drag or use arrow keys to orbit at a fixed scale, scroll to zoom, and separate layers to inspect the assembly.</p>
    <p>The reaction-to-fire modal lists each product's declared EN 13501-1 class in calculator order.
    Reference tables show product classes on the left, with smoke and flaming droplets stacked on the right.
    The worst-class card includes all façade products, including glazing and shading. The exposed-element card uses
    the last opaque exterior finish (or last opaque layer if no finish is selected). With air gaps, it uses the opaque
    layer immediately inside each cavity; multiple cavity faces are screened using the least favourable class.
    Adjacent opaque layers with a better principal class are only potential protection, not proof of fire resistance
    or encapsulation. Complete-system testing and classification remain necessary.
    Air-gap warnings identify cavity-adjacent products without changing their classes or quantifying risk.
    Air gaps and curtain-wall components trigger a cavity-barrier notice linked to CTE DB-SI, not a compliance check.
    General EPD notices identify generic/average datasets and non-Spanish EPD geography against an explicit Spain reference;
    they do not adjust GWP factors or infer a project country from the interface language.
    F and absent classifications require verification of the product declaration.</p>
    <p>    The main thermal card calculates one homogeneous vertical opaque wall using Rsi = 0.13 and Rse = 0.04
    m²K/W. Its editable layer table shows λ, shared thickness, R and each layer's share of total resistance
    (including surfaces), not individual U-values to add. The total-resistance metric is removed.
    The table also shows glazing U and its area-weighted contribution. The modal only contains map-based CTE comparison,
    without a general/CTE mode selector. Order layers inside to outside: a well-ventilated cavity excludes itself and all exterior layers,
    with Rse = Rsi at the cavity boundary. Missing conductivity/thickness is explicitly omitted and the
    result is marked partial. Openings use the calculator's Transparent share and total façade area,
    with no separate thermal area inputs. The confirmed source Conductivity values for Glazing are
    interpreted as glass Ug [W/m²K], not λ; other materials still use conductivity. A declared complete-window
    Uw takes precedence. Uglobal = Σ(Ui × Ai) / ΣAi weights the opaque and transparent areas, excluding
    shading. Using Ug estimates opaque + glass only, without frames; CTE opening checks still require Uw.
    The modal shows an indicative Ug-to-opening-limit bar when only glass data exist, explicitly without
    determining opening compliance. The opaque bar is labelled in red as opaque-only. A grey note explains
    that component U limits are necessary but do not replace the whole-building HE1 assessment.
    More than one distinct Glazing material blocks the opening calculation. Layer order is changed only
    in the carbon calculator; thermal thickness edits also update carbon quantities for m³/kg using the
    existing conversions. Other declared units retain their quantity and EPD factor. The worst declared
    component euroclass is shown, including exterior layers; it is not a tested assembly classification.
    The exposed-element euroclass follows the outer opaque finish or the layer immediately inside a ventilated cavity, as described above.
    CTE location and climate zone are obtained only from a successful map lookup. The mean façade U is
    area-weighted. CTE mode uses DB-HE1 table 3.1.1.a and annex B (14 June 2022), checks walls and windows
    separately and never substitutes this check for the building's K limit or full CTE compliance.</p>
  `;

  const ASSUMPTIONS_ES = `
    <h2>Metodología</h2>
    <p>Esta herramienta está pensada para ayudar en decisiones de diseño en fases tempranas, dando una estimación
    rápida y transparente del carbono incorporado (kgCO₂e/m²) de sistemas de fachada. Permite construir distintas
    composiciones y tipologías de fachada para hacerse una idea visual de cómo las decisiones de material afectan
    al comportamiento de carbono global.</p>
    <h3>Propósito</h3>
    <ul>
      <li>Permitir una comparación rápida entre opciones de fachada</li>
      <li>Apoyar la toma de decisiones antes de definir las especificaciones detalladas</li>
      <li>Dar una idea clara del impacto de carbono global de cada fachada</li>
      <li>Seguir la lógica LCA estándar (A1-A3) con entradas simplificadas</li>
    </ul>
    <h3>Principios importantes</h3>
    <p>Esta calculadora es intencionadamente simplificada. No es una herramienta LCA detallada, sino una ayuda de diseño.</p>
    <ul>
      <li><strong>Enfoque en fase temprana</strong> — pensada para fases de concepto y pre-diseño; las entradas se
      basan en conjuntos típicos y suposiciones de material por defecto; los resultados deben usarse para comparar,
      no para certificación o informes finales.</li>
      <li><strong>Unidades estandarizadas</strong> — los resultados se normalizan a kgCO₂e por unidad funcional de
      fachada (1 m² por defecto), permitiendo comparar sistemas directamente independientemente de su geometría.</li>
      <li><strong>Assumptions típicas de material</strong> — para mantener la herramienta rápida y usable se recurre
      a densidades típicas, espesores estándar, conjuntos constructivos habituales y valores representativos de
      EPD/dataset (p. ej. One Click LCA). Esto reduce la complejidad de entrada y mantiene la consistencia entre
      comparaciones, a costa de cierta incertidumbre aceptable en esta fase.</li>
      <li><strong>Geometría simplificada</strong> — los conjuntos de fachada se calculan por unidad funcional, no a
      partir de un modelo completo de edificio; elementos como ventanas, subestructura o muro cortina se simplifican
      con aproximaciones representativas.</li>
      <li><strong>No todos los elementos están modelados al detalle</strong> — elementos secundarios como soportes
      o sellados pueden simplificarse, representarse indirectamente, o excluirse cuando su impacto es bajo.</li>
    </ul>
    <h3>Fases del ciclo de vida</h3>
    <p>El carbono incorporado se calcula para las fases <strong>A1-A3</strong> (extracción de materia prima,
    transporte a fábrica, fabricación), expresado por
    <strong>unidad funcional</strong> de fachada (1 m² por defecto, pero se puede usar cualquier unidad de
    referencia). Los resultados también se pueden leer desglosados por <strong>tipo de fachada</strong> — Opaco,
    Acristalamiento y Sombreamiento — para ver cómo contribuye cada parte al total.</p>
    <h3>Fuentes de datos</h3>
    <ul>
      <li>Fuente principal: <strong>One Click LCA</strong> (RICS UK baseline dataset) cuando no había un EPD específico disponible.</li>
      <li><strong>EPDs</strong> (Declaraciones Ambientales de Producto) de fabricantes, en formatos como GlobalEPD, INIES, S-P (España), NIES.</li>
      <li>El país/localización procede del EPD del material seleccionado y no es una selección independiente.</li>
    </ul>
    <h3>Supuestos de espesor, masa y GWP</h3>
    <p>La base de datos sigue las 29 columnas A-AC de <strong>20261123_Façade CO2 Calculator.xlsm</strong>, hoja
    <strong>Lists</strong>, más el campo Uw de la aplicación. Selecciona Layer, Category, Tipo de material y Material en ese orden.
    Comments y Detalles del material documentan los supuestos de origen; los datos ausentes se mantienen vacíos,
    sin estimarlos. ID se muestra solo en la base de materiales. La columna G del catálogo configura las lamas,
    cobertura y perforación; las filas Air gap se vinculan a la cámara ventilada de la aplicación.
    Se conservan las soluciones personales. Se conserva la ayuda de conversión. GWP A1-A3 utiliza el valor fósil de la columna Q
    multiplicado por la cantidad. La calculadora muestra por separado el GWP fósil y el carbono biogénico (R)
    en kgCO₂e/m² de capa, con las mismas conversiones de cantidad y espesor; el biogénico no se suma al total fósil.
    El porcentaje de contribución de cada capa al GWP fósil total se pondera por su reparto de superficie.
    Los resultados principales se centran en el GWP fósil. El botón independiente Carbono biogénico abre su
    intensidad, total de proyecto y suma con signo fósil + biogénico, ponderados por área de fachada.
    Los factores ausentes o cantidades inválidas impiden calcular esta suma; las capas con área cero se excluyen.
    La suma utiliza los datos declarados, sin estimar emisiones finales ni representar un análisis completo del ciclo de vida.
    La información de conversión se conserva en la base; la calculadora muestra Comentarios.
    El campo % per m2 y los marcadores de datos desconocidos se conservan
    como información, sin inventar cantidades ni reparto de áreas del catálogo. La importación identifica
    los encabezados en vez de depender de posiciones fijas.</p>
    <p>El vidrio utiliza la columna declarada Transmitance (U), separada de la conductividad.
    La vida útil y el precio se conservan como datos de origen y no modifican A1-A3.</p>
    <p>El coste inicial y su desglose usan las mismas cantidades, factores de espesor/perforación y reparto
    de fachada que el carbono, respetando la unidad escrita en el precio. Las conversiones entre unidades
    utilizan densidad, espesor de referencia o masa por área declarados; un precio por m² corresponde
    al producto con ese espesor de referencia. Las celdas moradas conservan precio y unidad originales
    en el modal, pero su aportación convertida se incluye en el total. Los precios ausentes o inválidos,
    unidades no admitidas y conversiones sin datos se identifican y excluyen de un subtotal parcial
    indicado expresamente: no se tratan como cero.
    La cámara de aire de la aplicación no tiene coste de compra de material.
    Se muestra la vida útil sin inventar años para "igual que el edificio".
    Solo se calcula el coste inicial de los materiales, sin mantenimiento, reemplazos ni coste de ciclo de vida.</p>
    <h3>Orden y comparación del catálogo</h3>
    <p>Cada grupo se ordena por nombre traducido o GWP fósil/combinado por m²; los valores no disponibles quedan
    al final. Se pueden mover las tarjetas con cualquier criterio; cada criterio conserva su orden ajustado de forma independiente.
    Las soluciones se añaden a la comparación desde sus tarjetas del catálogo. La pestaña de comparación lee las composiciones seleccionadas
    sin cargarlas en la calculadora y reutiliza sus funciones de cantidades, repartos y transmitancia.
    Las carpetas personales se crean desde un modal; las soluciones se mueven arrastrando su tirador sobre la carpeta.
    Las carpetas con soluciones se conservan al exportar JSON. El nombre de la solución se edita al pulsarlo.
    El carbono se expresa por m² de fachada total. Los sectores circulares suman el 100% de contribuciones absolutas,
    y el total bajo cada circular es el GWP neto con signo del indicador de carbono activo,
    con el valor en kgCO₂e/m² y tres decimales al acercarse, junto al porcentaje del sector sobre el 100% del gráfico,
    independientemente del modo de reducción respecto a la referencia. El sector resalta su material asociado;
    las barras porcentuales muestran la reducción o el aumento absoluto al acercarse. En modo %, las etiquetas comparan con la referencia elegida,
    que aparece primero en las barras de GWP total. Las capas se emparejan por Category, priorizando morteros/revocos
    y conservando las coincidencias de producto cuando existen. Las barras porcentuales usan (opción − referencia) / |referencia| × 100;
    no hay porcentaje con referencia cero o ausente. Los factores ausentes no son cero. Solo se compara la U total de fachada.
    Los gráficos por capa y la axonometría comparten los colores por categoría. Para personalizarlos, usa Modificar paleta en la axonometría.
    Los gráficos por reparto siguen identificando los tipos de fachada. Cada gráfico de comparación se puede descargar
    en PNG con etiquetas, indicador activo, modo absoluto/relativo y referencia elegida. La exportación
    usa un formato vertical compacto, cifras en negrita junto a los nombres y los mismos datos, sectores y escalas.
    Solo los circulares exportados en valores absolutos muestran el porcentaje de contribución sobre cada sector,
    con un decimal; en valores relativos los sectores no llevan etiquetas. En una solución personal desbloqueada,
    Actualizar solo la miniatura usa la vista actual de la axonometría sin guardar cambios en la composición.
    Guardar cambios sobrescribe solo soluciones personales
    desbloqueadas. Guardar como crea un ID nuevo con el nombre elegido, sin alterar el original; las soluciones
    predeterminadas y bloqueadas solo se pueden copiar. Las predeterminadas no se pueden desbloquear,
    renombrar ni eliminar. Las soluciones personales eliminadas se conservan en Eliminadas recientemente
    durante 10 días en el mismo navegador, contados desde su eliminación.</p>
    <h3>Carbon score y alternativas</h3>
    <p>Carbon score conserva la clasificación cualitativa del Excel; no recalcula un ranking de factores EPD.
    Al seleccionar Alto o Muy alto aparece un aviso; para vidrios, solo aparece con Muy alto.
    Se muestra una alternativa Media y otra Baja, cuando existen.
    Se comparan materiales del mismo Layer y Category: pinturas solo con pinturas y morteros/revocos solo con
    morteros/revocos. Los revocos interiores de arcilla, yeso y otros plasters forman un grupo común aunque
    cambie el tipo de material, separado de las placas de yeso y otros tableros. Se prioriza la familia de producto
    más similar dentro de cada grupo de uso; una chapa de aluminio Muy alta puede proponer una chapa reciclada Alta
    en vez de un compuesto Medio menos similar. No se proponen entradas repetidas del mismo producto y EPD.
    No se inventan clasificaciones ni alternativas ausentes; X no es una clasificación y Very low
    sigue siendo distinto de Low. La errata Medum se interpreta como Medium sin cambiar el texto de origen.
    Cada alternativa muestra GWP en kgCO₂e/m² con las conversiones de la calculadora, su espesor por defecto
    y valores iniciales, frente a la configuración actual de la capa seleccionada. La reducción es
    (seleccionado − alternativa) / seleccionado × 100 y exige un valor seleccionado positivo. No se pondera
    esta comparación de capas por reparto de fachada ni área de proyecto. Las barras comparten escala;
    si aumenta el GWP se indica un aumento y los datos ausentes no se tratan como cero. Aplicar una alternativa
    usa esos mismos valores por defecto, sin sobrescribir preferencias de conversión guardadas.
    Las propuestas no garantizan prestaciones equivalentes ni menor GWP del conjunto: hay que verificar cantidades,
    espesor y requisitos térmicos, de fuego, acústicos, solares y estructurales. La sustitución siempre es voluntaria.</p>
    <h3>PDF de EPD</h3>
    <p>El botón EPD junto a Añadir al catálogo muestra cada capa con el nombre de Material.
    Sin PDF adjunto aparece <strong>N/A: consulted 10/2026</strong>.
    Los PDF de <code>EPD/</code> se vinculan por el identificador de Excel <strong>EPD Number / link</strong>
    y el nombre del archivo, tolerando diferencias de espacios, guiones y guiones bajos. Las coincidencias
    ambiguas detienen la vinculación, sin adivinar. Ejecuta <code>python tools/link_epds.py</code> al añadir PDF;
    la reimportación de Excel también actualiza los enlaces. No se copian ni modifican PDF.
    Selecciona un material en el modal para previsualizar su PDF o abrirlo en otra pestaña.
    Se conservan las referencias explícitas <code>epdPdf</code> fuera de esta carpeta, incluidos los enlaces HTTPS.
    La importación conserva este campo opcional si no cambia la identidad del material.
    Euroclass source se muestra junto a cada capa en el modal de reacción al fuego.</p>
    <h3>Hormigón armado</h3>
    <p>La ayuda opcional de hormigón armado usa masa de hormigón = espesor × densidad y, por defecto,
    masa de acero = 1,5% de la masa de hormigón. Sus valores de partida son 2400 kg/m³ de densidad,
    1,6 kgCO₂e/kg de acero y 90 kgCO₂e/m² de hormigón; los datos guardados de la fila tienen prioridad.
    Si existe un factor de hormigón por m³ y no por m², se convierte usando el espesor. La ayuda suma el GWP
    del hormigón y la masa de acero × su factor. Al aplicarla se guarda un ajuste de esa fila sin modificar
    la EPD original; los cambios posteriores de espesor recalculan el modelo aplicado. Son suposiciones
    preliminares, no un dimensionado de armaduras ni factores universales del hormigón.</p>
    <h3>Alcance</h3>
    <p>El transporte (A4) queda excluido de las filas, los porcentajes y los totales del proyecto. Se mantienen
    las proporciones de fachada por tipo para ponderar A1-A3 por superficie opaca, transparente y de sombreado.</p>
    <p>La tabla de capas ocupa el ancho completo y añade filas debajo de las existentes. Se elimina su columna
    Share, manteniendo la ponderación por tipo en los resultados. Debajo se agrupan unidad funcional y reparto
    de fachada a la izquierda, y CO₂, métricas térmicas en directo y euroclases a la derecha. El icono junto
    a Añadir al catálogo muestra la falta de marco o sistema de muro cortina y avisos de EPD genéricas o de otros países. Los resultados térmicos y de
    reacción al fuego tienen iconos propios con sus avisos seleccionados. Ocultar un aviso del icono no desactiva
    la validación de datos ni la comparación CTE. El mapa/comparación CTE y el detalle de euroclases conservan sus modales.
    Borrar solución restablece capas, áreas y ubicación térmica previa confirmación, sin borrar materiales,
    entradas de catálogo ni preferencias de conversión guardadas.</p>
    <p>El vidrio requiere un marco o sistema de muro cortina; el sombreamiento requiere una subestructura de sombreamiento.
    Si falta alguno, aparece un aviso general y es necesario añadirlo para ver los totales de carbono del proyecto o guardar la solución en el catálogo.
    Los resultados térmicos siguen siendo preliminares; el recuadro principal muestra solo métricas y
    contribuciones. El área total inicial/al borrar es 1 m². El modal CTE muestra recuadros de ubicación y
    comparación sobre el mapa, destaca U calculada y límites por componente por separado y termina con la
    fórmula ponderada y referencias. El alcance detallado permanece aquí. Las consultas Nominatim se inician
    por el usuario, con caché de sesión y límite de una por segundo por navegador; un despliegue multiusuario
    necesita un proxy compartido con limitación o un proveedor alternativo. Los servicios reciben solo coordenadas,
    nunca datos de materiales.</p>
    <p>Solo tienen controles de área los tipos de capa presentes. Si hay solo opaco o transparente ocupa
    el 100%; si hay ambos, editar uno actualiza el otro al porcentaje complementario. Al añadir el segundo
    tipo se inicia un reparto 50/50. Los tipos eliminados tienen área cero y el sombreamiento es independiente.</p>
    <h3>Catálogo</h3>
    <p>El GWP de las miniaturas es A1-A3 en kgCO₂e/m² de fachada total: usa los mismos cálculos por capa,
    escala de unidad funcional y reparto de superficies opaca/transparente/sombreado que la calculadora
    principal, sin A4. Las nuevas entradas guardan capas y reparto de áreas y se recalculan con la base
    de materiales actual. Los predeterminados del Excel aparecen arriba de las soluciones manuales, agrupados
    en Curtain wall, Curtain wall with shading, Ventilated facade y ETICS. Si falta el área funcional se usa
    1 m²; si falta el área total se usa la funcional. Los porcentajes iniciales dependen de las capas:
    100% opaca o transparente, 50/50 si hay ambas,
    y cobertura de sombreado del 100% cuando se incluye. Las áreas guardadas tienen prioridad para los
    tipos presentes; los ausentes son cero y un único tipo opaco/transparente ocupa el 100%. Los valores
    iniciales son editables y compartidos por los cálculos de carbono y transmitancia.
    Las entradas sin cantidades calculables, capas o con áreas guardadas inválidas muestran datos incompletos,
    sin presuponer GWP. Las entradas antiguas que solo conservan totales deben guardarse de nuevo desde
    la calculadora. El catálogo del Excel se importa con tools/extract_catalogue_from_xlsx.py y Lists con
    tools/extract_from_xlsx.py. Las celdas largas de la base se pueden desplazar verticalmente.</p>
    <p>La base permite buscar en todos los campos, combinar filtros Layer/Categoría/Tipo/País y ordenar
    los materiales A-Z o Z-A, sin modificar el orden de los datos guardados. Selecciona una tarjeta del
    catálogo o Abrir en calculadora para copiar sus capas y áreas guardadas. Si hay trabajo previo se pide
    confirmación antes de sustituirlo. Las cantidades ausentes usan valores automáticos compatibles; las áreas no definidas
    usan los mismos valores iniciales que el GWP del catálogo, sin aviso por falta de reparto.</p>
    <p>Las cantidades vacías usan el resultado compatible del conversion helper (incluidos sus datos guardados),
    escalado una sola vez por el área funcional. Salvo el sombreado de lamas, los materiales declarados en m² usan el área funcional
    como cantidad, aunque tengan cantidades o conversiones guardadas. Sus dimensiones usan los valores de la
    base y no se editan, salvo Shading / Shading y los materiales marcados con espesor editable
    (incluidos Ceramic panel O_EF_22 y Timber sandwich panel O_ML_09): este escala el GWP proporcionalmente al espesor
    de referencia de la base, sin modificar el factor de la EPD. Si falta, se requiere introducir el espesor
    de referencia de la EPD. No se ofrece conversión manual de cantidad en m². Las otras unidades muestran
    un lápiz cuando su cantidad es editable.
    Las cantidades manuales, incluido cero, tienen prioridad; borrarlas restaura el modo automático. El espesor
    usa el mismo valor guardado o por defecto del material en el helper y el cálculo térmico. Los cambios válidos
    de dimensiones del helper actualizan inmediatamente las cantidades compatibles, incluidas las ya aplicadas.
    Las cantidades automáticas editables se indican mediante fondo gris, sin texto adicional; las de m² son
    datos de solo lectura, con acceso al editor cuando el material admite cambiar el espesor. Si el valor
    por defecto falta, es ambiguo o incompatible, se muestra un aviso sin inventar una cantidad. El % por m² del
    Excel sigue siendo informativo. Los encabezados de la base quedan fijos dentro de la lista desplazable.</p>
    <p>El sombreado tiene una configuración compartida que se guarda con cada solución del catálogo. El continuo/celosía
    paralelo a la fachada usa el porcentaje de sombreado: se sugieren 50% para celosía, 75% para continuo parcial
    y 100% para segunda piel continua. Las lamas requieren profundidad D y espaciado S; la conversión 8 obtiene
    D/S m² de material por m² de fachada servida para un juego, sumando las direcciones combinadas.
    Este factor se aplica directamente a m², con el espesor a m³,
    y con espesor y densidad del material o guardada a kg (conversión 9). Las lamas usan el área total de fachada,
    sin aplicar el porcentaje guardado del sombreado continuo. El porcentaje solo se muestra para continuo/celosía.
    Se pueden combinar lamas horizontales y verticales, cada dirección con D, S y ángulo independientes.
    D es la anchura real de la lama. 0° es la posición horizontal/vertical base, con giro de −90° a +90°.
    Girar no cambia el carbono. Se suma D/S de las direcciones activas sin descontar los cruces.
    Las profundidades proyectadas antiguas se convierten a anchuras reales al cargar, conservando las cantidades.
    Las barras abarcan 0–5 m con pasos de 0,05 m, y los ángulos avanzan en pasos de 5°.
    Las dimensiones cero son inválidas. Una separación igual al alto representado coloca una lama arriba y
    otra abajo; las lamas de borde son esquemáticas y no modifican el factor de área D/S.
    La subestructura no se multiplica por el factor de área de lamas. Se avisa si faltan
    geometría o datos del material; no se presupone una masa genérica. Cada material Shading / Shading tiene
    un porcentaje independiente de huecos: 0% es sólido y 100% no deja material. El GWP y la masa se multiplican
    una sola vez por la fracción sólida, sin modificar el factor declarado ni la cantidad bruta. Se guarda con la solución.</p>
    <h3>Transmitancia térmica</h3>
    <p>El visor esquemático para ordenador ofrece una muestra fija de 1 × 1 m para cualquier solución,
    o una vista del área total con alto introducido y ancho calculado como área total de fachada / alto.
    La configuración de vista no cambia las cantidades ni el CO₂. Los espesores se indican en metros.
    Se simplifican las repeticiones en fachadas muy grandes. Las dimensiones y ángulos de las lamas se editan con
    deslizadores y campos numéricos sincronizados. Todas las capas, incluidas subestructuras, vidrio y shading, siguen el orden
    de las filas de la calculadora de interior a exterior, con sus espesores compartidos. La primera fila, arriba,
    es la interior; la última, abajo, es la exterior. Las ventanas con Window frame son una excepción al apilado:
    vidrio y marco comparten una posición centrada dentro del espesor del muro opaco, sin introducir una separación
    entre sus capas. En muros muy finos se adapta visualmente el fondo de la ventana para que quede totalmente embebida.
    Los colores identifican categorías de material; por defecto, el sombreado se muestra en naranja tostado.
    Los huecos rectangulares conservan el porcentaje transparente, con ventanas repetidas de 1 m de ancho cuando
    las dimensiones lo permiten, ajustando separaciones y antepecho. El marco genérico ocupa un 15% del hueco,
    solo a efectos visuales. Las lamas empiezan en un borde y se recortan al perímetro de fachada,
    con las dimensiones y ángulos compartidos; al combinar direcciones
    se entrelazan ambos juegos en el mismo espesor. Ceramic lattice muestra huecos rectangulares alternados,
    no agujeros redondos. La cobertura continua/celosía se retira primero sobre la ventana y después
    alrededor, independientemente de las perforaciones del material. Cada capa sigue a la anterior; al mover las filas,
    también se mueve su geometría. Las perforaciones se muestran como una malla regular de pequeños agujeros redondos;
    los porcentajes de huecos muy altos se representan esquemáticamente. Los bastidores opacos tienen una modulación de 0,60 m.
    El sombreado continuo tiene un marco perimetral y una malla de aproximadamente 1 m solo en la zona cubierta;
    su cantidad de subestructura en el proyecto se pondera por ese porcentaje. Por defecto, la cobertura es del 100%
    y los huecos del 20%; ambos valores se pueden editar. Los soportes de lamas siguen su posición y enmarcan
    el perímetro opaco y los huecos. Las lamas grandes se dibujan proporcionalmente más pequeñas solo en la
    muestra de 1 × 1 m, sin cambiar el cálculo.
    El muro cortina incluye vidrio modulado a 1,50 m, montantes y abrazaderas solo visuales. El aislamiento muestra
    curvas en los cantos y la mampostería juntas genéricas. Los paneles de acabado exterior que no son mortero
    muestran juntas esquemáticas de 0,60 m. Los espesores finos o ausentes se amplían sin cambiar los cálculos.
    Arrastra o usa las flechas para girar con escala fija, la rueda para acercar y la vista separada para inspeccionar las capas.</p>
    <p>El modal de reacción al fuego enumera la clase EN 13501-1 declarada de cada producto en el orden
    de la calculadora. Las clases de producto aparecen en una tabla a la izquierda; humo y gotas inflamadas
    se apilan a la derecha.
    Las clases con colores y los recuadros de clase exterior y más desfavorable consideran
    todas las capas, incluidos vidrio y sombreamiento. Las capas opacas A1/A2 contiguas solo indican protección potencial, no resistencia
    al fuego ni encapsulación acreditada. Los avisos de cámara de aire identifican productos contiguos,
    sin cambiar sus clases ni cuantificar el riesgo. F y las clases ausentes requieren comprobar la declaración.</p>
    <p>    El recuadro térmico principal calcula un único cerramiento opaco vertical homogéneo con Rsi = 0.13 y Rse = 0.04
    m²K/W. Su tabla editable muestra λ, espesor compartido, R y el porcentaje de resistencia total de cada capa
    (incluidas las superficies), no transmitancias individuales que se suman. Se elimina la métrica de resistencia
    total. La tabla también muestra la U del vidrio y su contribución ponderada. El modal contiene solo la comparación
    CTE mediante mapa, sin selector general/CTE. Ordena las capas de interior a exterior: una cámara muy ventilada excluye su resistencia y las capas
    exteriores, usando Rse = Rsi en su límite. Las capas sin conductividad/espesor se omiten explícitamente y
    el resultado se marca parcial. Los huecos usan el porcentaje Transparent y el área total del reparto
    de fachada de la calculadora, sin entradas térmicas independientes. Los valores Conductivity del Excel
    confirmados para Glazing se interpretan como Ug del vidrio [W/m²K], no λ; el resto usa conductividad.
    Una Uw declarada de ventana completa tiene prioridad. Uglobal = Σ(Ui × Ai) / ΣAi pondera las áreas opaca
    y transparente, sin sombreado. Usar Ug estima opaco + vidrio sin marco; comparar el hueco con CTE requiere Uw.
    Si solo hay Ug, el modal muestra una barra orientativa frente al límite de huecos, sin concluir cumplimiento.
    La barra opaca se identifica en rojo como solo opaca. Una nota gris aclara que los límites U por componente
    son necesarios, pero no sustituyen la evaluación HE1 del edificio completo.
    Varios materiales Glazing distintos bloquean el cálculo de huecos. El orden se cambia solo en la
    calculadora de carbono; editar el espesor térmico actualiza también las cantidades de carbono en m³/kg
    con las conversiones existentes. Otras unidades conservan cantidad y factor EPD. Se muestra la peor
    euroclase declarada de los componentes, incluidas las capas exteriores, no una clasificación ensayada
    del sistema. El indicador expuesto usa el acabado opaco exterior o la capa inmediatamente interior a una cámara ventilada, como se explica arriba.
    La ubicación y zona CTE proceden exclusivamente de una consulta correcta del mapa. La U media se
    pondera por superficies. El modo CTE usa tabla 3.1.1.a y anejo B del DB-HE1 (14 junio 2022), comprueba
    muros y huecos por separado y no sustituye el límite K del edificio ni la comprobación completa del CTE.</p>
  `;

  // ---------- About LCAx tab ----------
  function renderAboutTab() {
    const lang = window.i18n.getLang();
    const container = frag();
    container.appendChild(el(`<div class="card prose">${lang === "es" ? ABOUT_ES : ABOUT_EN}</div>`));
    return container;
  }

  const ABOUT_EN = `
    <h2>Future developments</h2>
    <p>Concrete ways this tool could grow, beyond what's built today.</p>
    <h3>1. Using LCAx</h3>
    <p><a href="https://docs.lcax.org" target="_blank" rel="noopener">LCAx</a> is a real open-source package
    (<code>pip install lcax</code> / <code>npm install lcax</code>, Rust core with Python/TypeScript bindings) for
    exchanging LCA data: <code>EPD</code>, <code>Product</code>, <code>Assembly</code> and <code>Project</code>
    objects with impacts keyed by life cycle module (<code>epd.impacts[GWP][A1A3]</code>), which maps closely to the
    GWP A1-A3 / A4 columns used in this tool. It also ships <code>convert_ilcd()</code>, which converts an EPD
    published in the <strong>ILCD+EPD</strong> format (used by most national EPD programmes: EPD Norway, IBU,
    INIES...) directly into a validated LCAx object. It is <strong>not</strong> a searchable public database of
    materials — it's a conversion/validation/calculation toolkit. The <code>tools/import_from_ilcd.py</code> script
    already uses <code>convert_ilcd()</code> to turn an ILCD-format EPD file into a record for
    <code>data/materials.json</code>, replacing manual copy-pasting from EPD PDFs with an automatic,
    schema-validated conversion. A further step would be exporting the database using
    <code>epd.dumps()</code>/<code>EPD.loads()</code> so it's also a valid document in LCAx's own schema, gaining
    interoperability with any other tool that speaks LCAx. <a href="https://eco-portal.eco-platform.org/#epdtable"
    target="_blank" rel="noopener">ECO Portal</a> (ECO Platform) is a genuine public source of ILCD-format EPDs — a
    federated gateway to roughly 41,000 EPDs from European programme operators — though its programmatic API is
    tiered (free only for approved non-commercial tools) and would need requesting access.</p>
    <h3>2. Benchmarking the database against Building Transparency / EC3</h3>
    <p><a href="https://buildingtransparency.org" target="_blank" rel="noopener">Building Transparency</a> is a
    nonprofit that runs <strong>EC3</strong> (Embodied Carbon in Construction Calculator), a free, open-access,
    globally available tool built on a large digitized database of verified EPDs. Beyond individual EPDs, EC3
    exposes <strong>industry-average and category-benchmark GWP values</strong> per material type and region. A
    natural improvement here would be cross-checking (or refreshing) this tool's per-material GWP values and
    thickness/mass assumptions against EC3's category averages — giving each material a transparent, independently
    sourced sanity check instead of relying solely on the original One Click LCA / manufacturer EPD baseline.</p>
    <h3>3. Studying CarbonSpace</h3>
    <p><a href="https://carbonspace.earth" target="_blank" rel="noopener">CarbonSpace</a> is a free, web-based
    embodied-carbon design tool built by MVRDV NEXT (the R&amp;D unit of architecture firm MVRDV) for the same
    early-design use case this tool targets: instead of requiring detailed models, it estimates embodied carbon
    from simple rules of thumb and rough inputs such as floor/façade area, linked to a carbon database modelled on
    a simplified version of the open-source <strong>Ökobaudat</strong> dataset. Worth studying for two reasons: it
    validates the early-stage, simplified-geometry approach this tool already takes, and Ökobaudat is another
    potential open data source (alongside EC3) for cross-checking or expanding material GWP values beyond the
    original One Click LCA / manufacturer EPD baseline.</p>
  `;

  const ABOUT_ES = `
    <h2>Desarrollos futuros</h2>
    <p>Formas concretas en las que esta herramienta podría crecer, más allá de lo que ya está construido.</p>
    <h3>1. Uso de LCAx</h3>
    <p><a href="https://docs.lcax.org" target="_blank" rel="noopener">LCAx</a> es un paquete open-source real
    (<code>pip install lcax</code> / <code>npm install lcax</code>, núcleo en Rust con bindings de Python/TypeScript)
    para intercambiar datos LCA: objetos <code>EPD</code>, <code>Product</code>, <code>Assembly</code> y
    <code>Project</code> con impactos por módulo de ciclo de vida (<code>epd.impacts[GWP][A1A3]</code>), que mapea
    bien con las columnas GWP A1-A3 / A4 usadas aquí. También incluye <code>convert_ilcd()</code>, que convierte un
    EPD publicado en formato <strong>ILCD+EPD</strong> (el que usan la mayoría de programas EPD nacionales: EPD
    Norway, IBU, INIES...) directamente en un objeto validado de LCAx. <strong>No</strong> es una base de datos
    pública de materiales consultable — es un conjunto de herramientas de conversión/validación/cálculo. El script
    <code>tools/import_from_ilcd.py</code> ya usa <code>convert_ilcd()</code> para convertir un fichero EPD en
    formato ILCD en un registro de <code>data/materials.json</code>, sustituyendo la copia manual desde PDFs de EPD
    por una conversión automática y validada por esquema. Un siguiente paso sería exportar la base de datos también
    con <code>epd.dumps()</code>/<code>EPD.loads()</code> para que sea un documento válido en el propio esquema de
    LCAx, ganando interoperabilidad con cualquier otra herramienta que hable LCAx. <a
    href="https://eco-portal.eco-platform.org/#epdtable" target="_blank" rel="noopener">ECO Portal</a> (ECO
    Platform) es una fuente pública real de EPDs en formato ILCD — una pasarela federada a unos 41.000 EPDs de
    operadores de programa europeos — aunque su API programática tiene tarificación por niveles (gratis solo para
    herramientas no comerciales aprobadas) y requeriría solicitar acceso.</p>
    <h3>2. Contrastar la base de datos con Building Transparency / EC3</h3>
    <p><a href="https://buildingtransparency.org" target="_blank" rel="noopener">Building Transparency</a> es una
    organización sin ánimo de lucro que gestiona <strong>EC3</strong> (Embodied Carbon in Construction Calculator),
    una herramienta gratuita y de acceso abierto, disponible globalmente, construida sobre una gran base de datos
    digitalizada de EPDs verificados. Más allá de EPDs individuales, EC3 ofrece <strong>valores medios de GWP por
    industria y categoría de material</strong>, por tipo de material y región. Una mejora natural aquí sería
    contrastar (o actualizar) los valores de GWP y las assumptions de espesor/masa por material de esta herramienta
    con las medias por categoría de EC3 — dando a cada material una verificación transparente e independiente, en
    lugar de depender solo de la base original de One Click LCA / EPD del fabricante.</p>
    <h3>3. Estudiar CarbonSpace</h3>
    <p><a href="https://carbonspace.earth" target="_blank" rel="noopener">CarbonSpace</a> es una herramienta gratuita
    de diseño de carbono incorporado, basada en web, construida por MVRDV NEXT (la unidad de I+D del estudio de
    arquitectura MVRDV) para el mismo caso de uso de fase temprana que persigue esta herramienta: en lugar de
    requerir modelos detallados, estima el carbono incorporado a partir de reglas simples y entradas aproximadas
    como el área de planta/fachada, vinculadas a una base de datos de carbono modelada sobre una versión
    simplificada del dataset open-source <strong>Ökobaudat</strong>. Vale la pena estudiarla por dos razones:
    valida el enfoque de fase temprana y geometría simplificada que ya sigue esta herramienta, y Ökobaudat es otra
    fuente de datos abierta potencial (junto a EC3) para contrastar o ampliar los valores de GWP de materiales más
    allá de la base original de One Click LCA / EPD del fabricante.</p>
  `;

  // ---------- Event handling ----------
  function attachEvents() {
    document.body.addEventListener("click", onClick);
    document.body.addEventListener("change", onChange);
    document.body.addEventListener("input", onInput);
    document.body.addEventListener("submit", onSubmit);
    for (const type of ["pointerover","pointerout","focusin","focusout"]) {
      document.body.addEventListener(type, onComparisonHover);
    }
  }

  function onClick(e) {
    if (e.target.id === "calculator-warnings-overlay") {
      closeWarningsModal();
      return;
    }
    if (e.target.id === "fire-modal-overlay") {
      closeFireModal();
      return;
    }
    if (e.target.id === "price-modal-overlay") {
      closePriceModal();
      return;
    }
    if (e.target.id === "carbon-alert-overlay") {
      closeCarbonAlert();
      return;
    }
    if (e.target.id === "epd-modal-overlay") {
      closeEpdModal();
      return;
    }
    if (e.target.id === "conv-modal-overlay") {
      state.convModalRowId = null;
      renderConversionModal();
      return;
    }
    if (e.target.id === "assumption-modal-overlay") {
      state.assumptionModalIndex = null;
      renderAssumptionModal();
      return;
    }
    if (e.target.id === "info-modal-overlay") {
      state.infoModalIndex = null;
      renderInfoModal();
      return;
    }
    const tabBtn = e.target.closest("button[data-tab]");
    if (tabBtn) {
      state.activeTab = tabBtn.dataset.tab;
      render();
      return;
    }
    if (e.target.id === "lang-toggle") {
      window.i18n.setLang(window.i18n.getLang() === "en" ? "es" : "en");
      render();
      return;
    }
    if (e.target.id === "material-modal-overlay") {
      state.materialModalOpen = false;
      state.editingMaterialIndex = null;
      render();
      return;
    }
    const action = e.target.closest("[data-action]");
    if (!action) return;
    const act = action.dataset.action;

    if (act === "material-conversion-open") {
      openMaterialConversions(action.closest("form"));
    } else if (act === "material-conversion-apply" || act === "material-conversion-cancel") {
      const dialog = action.closest("dialog");
      if (act === "material-conversion-apply") {
        const form = dialog.closest("form");
        const ids = $all('input[type="checkbox"]:checked', dialog).map((input) => Number(input.value)).sort((a,b) => a-b);
        form.elements.conversionNumbers.value = ids.join(",");
        $("[data-material-conversion-summary]", form).textContent = ids.join(", ") || t("dbNoConversion");
      }
      dialog.close();
    } else if (act === "close-carbon-alert") {
      closeCarbonAlert();
    } else if (act === "use-carbon-alternative") {
      useCarbonAlternative(Number(action.dataset.materialIndex));
    } else if (act === "open-price-modal") {
      state.priceModalOpen = true;
      renderPriceModal();
    } else if (act === "close-price-modal") {
      closePriceModal();
    } else if (act === "open-calculator-warnings") {
      state.warningSection = action.dataset.warningSection || "general";
      state.warningsModalOpen = true;
      updateWarningsDisplay();
    } else if (act === "close-calculator-warnings") {
      closeWarningsModal();
    } else if (act === "clear-solution") {
      resetSolution();
    } else if (act === "db-reset-filters") {
      state.databaseFilters = { search: "", layer: "", category: "", materialType: "", country: "", sort: "source" };
      render();
    } else if (act === "guide-open") {
      state.guideTopic = action.dataset.guideTopic;
      renderGuideModal();
    } else if (act === "guide-close") {
      closeGuideModal();
    } else if (act === "guide-calculator" || act === "guide-catalogue") {
      state.guideTopic = null;
      state.activeTab = act === "guide-calculator" ? "calculator" : "catalogue";
      if (state.activeTab === "catalogue") {
        state.catalogueFamily = "";
        state.catalogueManualFolder = "";
      }
      render();
      window.scrollTo({top:0,left:0});
    } else if (act === "catalogue-folder-create") {
      state.catalogueFolderEditing = null;
      state.catalogueFolderModalOpen = true;
      renderCatalogueFolderModal();
    } else if (act === "catalogue-folder-rename") {
      state.catalogueFolderEditing = action.dataset.folder;
      state.catalogueFolderModalOpen = true;
      renderCatalogueFolderModal();
    } else if (act === "catalogue-folder-delete") {
      if (updateCatalogueFolder(action.dataset.folder,null)) render();
    } else if (act === "catalogue-folder-close") {
      closeCatalogueFolderModal();
    } else if (act === "catalogue-compare") {
      const id = Number(action.dataset.catId);
      if (state.comparisonIds.includes(id)) state.comparisonIds = state.comparisonIds.filter((value) => value !== id);
      else state.comparisonIds.push(id);
      if (!state.comparisonIds.includes(state.comparisonReference)) state.comparisonReference = state.comparisonIds[0] ?? null;
      render();
    } else if (act === "comparison-remove") {
      const id = Number(action.dataset.catId);
      state.comparisonIds = state.comparisonIds.filter((value) => value !== id);
      if (!state.comparisonIds.includes(state.comparisonReference)) state.comparisonReference = state.comparisonIds[0] ?? null;
      render();
    } else if (act === "catalogue-open-comparison") {
      state.activeTab = "comparison";
      render();
      window.scrollTo({top:0,left:0});
    } else if (act === "catalogue-folder-open" || act === "catalogue-folder-back") {
      state.catalogueManualFolder = act === "catalogue-folder-open" ? action.dataset.folder : "";
      render();
    } else if (act === "comparison-catalogue") {
      state.activeTab = "catalogue";
      render();
    } else if (act === "comparison-toggle-metric" || act === "comparison-toggle-mode") {
      if (act === "comparison-toggle-metric") state.comparisonMetric = state.comparisonMetric === "fossil" ? "combined" : "fossil";
      else state.comparisonMode = state.comparisonMode === "values" ? "percent" : "values";
      render();
      $(`[data-action="${act}"]`)?.focus();
    } else if (act === "catalogue-family") {
      if (!CATALOGUE_FAMILIES.some(([key]) => key === action.dataset.family)) return;
      state.catalogueFamily = action.dataset.family;
      render();
      $("[data-action='catalogue-back']").focus({ preventScroll: true });
    } else if (act === "catalogue-back") {
      const family = state.catalogueFamily;
      state.catalogueFamily = "";
      render();
      $(`[data-family="${family}"]`)?.focus({ preventScroll: true });
    } else if (act === "catalogue-load" || act === "catalogue-edit") {
      if (e.target.closest("details, label, input, textarea, select, a")) return;
      const item = state.catalogue.find((entry) => entry.id === Number(action.dataset.catId));
      if (loadCatalogueSolution(item)) {
        if (act === "catalogue-edit") state.catalogueEditingId = item.id;
        render();
        window.scrollTo({ top: 0, left: 0 });
      }
    } else if (act === "open-slats-modal" || act === "close-slats-modal") {
      state.slatsModalOpen = act === "open-slats-modal";
      renderSlatsModal();
      if (state.slatsModalOpen) {
        $("#facade-view")?.scrollIntoView({block:"start"});
        $("#shading-orientation")?.focus({preventScroll:true});
      } else $("[data-action='open-slats-modal']")?.focus();
    } else if (act === "open-epd-modal") {
      state.epdModalOpen = true;
      state.epdRowId = null;
      renderEpdModal();
    } else if (act === "close-epd-modal") {
      closeEpdModal();
    } else if (act === "select-epd-layer") {
      state.epdRowId = Number(action.dataset.row);
      renderEpdModal();
      $(`[data-action="select-epd-layer"][data-row="${state.epdRowId}"]`)?.focus();
    } else if (act === "open-fire-modal") {
      state.fireModalOpen = true;
      renderFireModal();
    } else if (act === "close-fire-modal") {
      closeFireModal();
    } else if (act === "open-thermal-modal") {
      window.thermalUI.open();
    } else if (act === "add-row") {
      const previousTypes = facadeTypesForRows(state.rows);
      const row = newRow();
      state.rows.push(row);
      syncFacadeShares(previousTypes);
      render();
      $('[data-action="add-row"]')?.focus({ preventScroll: true });
    } else if (act === "remove-row") {
      const previousTypes = facadeTypesForRows(state.rows);
      const previousWarnings = solutionRequirementWarnings();
      const id = Number(action.dataset.row);
      state.rows = state.rows.filter((r) => r.id !== id);
      syncFacadeShares(previousTypes);
      showNewSupportWarnings(previousWarnings);
      render();
    } else if (act === "move-row-up" || act === "move-row-down") {
      const index = state.rows.findIndex((r) => r.id === Number(action.dataset.row));
      const targetIndex = index + (act === "move-row-up" ? -1 : 1);
      if (index >= 0 && targetIndex >= 0 && targetIndex < state.rows.length) {
        [state.rows[index], state.rows[targetIndex]] = [state.rows[targetIndex], state.rows[index]];
        render();
      }
    } else if (act === "open-conv-modal") {
      state.convModalRowId = Number(action.dataset.row);
      renderConversionModal();
    } else if (act === "close-conv-modal") {
      state.convModalRowId = null;
      renderConversionModal();
    } else if (act === "apply-shading-thickness") {
      const row = state.rows.find((item) => item.id === Number(action.dataset.row));
      const card = action.closest(".conv-card");
      if (!row || !card) return;
      const error = setRowThickness(row, $("[data-shading-thickness]",card).valueAsNumber);
      updateShadingThicknessResult(card,row,error);
      if (error || action.disabled) return;
      state.convModalRowId = null;
      renderConversionModal();
      updateTotalsDisplay();
    } else if (act === "apply-conv-result") {
      const card = action.closest(".conv-card");
      const row = state.rows.find((item) => item.id === Number(action.dataset.row));
      if (rowDerived(row).material?.unit === "m2") {
        state.calculatorNotice = "quantityM2Fixed";
        updateWarningsDisplay();
        return;
      }
      if (row && card && card._lastResult != null && Number.isFinite(card._lastResult)) {
        const def = CONVERSION_DEFS.find((item) => item.id === Number(card.dataset.conv));
        row.quantity = isSlattedShading(rowDerived(row).material) && def
          ? conversionValueForRow(def.id, row) * state.functionalUnitArea : card._lastResult;
        if (def?.fields.some((field) => field.key === "thickness")) {
          row.thickness = conversionValuesForRow(def, row).thickness;
          saveConversionSettings(row);
        }
        updateQuantityInput(row);
        state.convModalRowId = null;
        renderConversionModal();
        updateTotalsDisplay();
      }
    } else if (act === "apply-rc-result") {
      const card = action.closest(".conv-card");
      const row = state.rows.find((item) => item.id === Number(action.dataset.row));
      if (rowDerived(row).material?.unit === "m2") {
        state.calculatorNotice = "quantityM2Fixed";
        updateWarningsDisplay();
        return;
      }
      if (row && card && Number.isFinite(card._lastResult)) {
        row.gwpPerDeclaredUnitOverride = card._lastResult;
        row.reinforcedConcreteApplied = { ...card._lastInputs };
        row.thickness = card._lastInputs.thickness;
        row.quantity = state.functionalUnitArea;
        updateQuantityInput(row);
        saveConversionSettings(row);
        state.convModalRowId = null;
        renderConversionModal();
        updateTotalsDisplay();
      }
    } else if (act === "show-assumption") {
      state.assumptionModalIndex = Number(action.dataset.index);
      renderAssumptionModal();
    } else if (act === "close-assumption-modal") {
      state.assumptionModalIndex = null;
      renderAssumptionModal();
    } else if (act === "show-info") {
      state.infoModalIndex = Number(action.dataset.index);
      renderInfoModal();
    } else if (act === "close-info-modal") {
      state.infoModalIndex = null;
      renderInfoModal();
    } else if (act === "db-add") {
      state.editingMaterialIndex = -1;
      state.materialModalOpen = true;
      render();
    } else if (act === "db-edit") {
      state.editingMaterialIndex = Number(action.dataset.index);
      state.materialModalOpen = true;
      render();
    } else if (act === "db-delete") {
      const idx = Number(action.dataset.index);
      if (confirm(t("dbConfirmDelete")) && storeLocalMaterial(idx, null)) {
        render();
      }
    } else if (act === "comparison-download") {
      downloadComparisonChart(action.dataset.chart,action.dataset.catId == null ? null : Number(action.dataset.catId),action);
    } else if (act === "modify-category-palette") {
      openCategoryPalette();
    } else if (act === "catalogue-download") {
      downloadCatalogue();
    } else if (act === "catalogue-refresh-thumbnail") {
      const item = state.catalogue.find((entry) => entry.id === Number(action.dataset.catId));
      if (refreshCatalogueThumbnail(item)) {
        state.activeTab = "catalogue";
        render();
      }
    } else if (act === "open-biogenic-modal") {
      state.biogenicModalOpen = true;
      renderBiogenicModal();
    } else if (act === "close-catalogue-modal") {
      closeCatalogueModal();
    } else if (act === "open-catalogue-modal" || act === "catalogue-save-as") {
      if (!requireSolutionSupports()) return;
      const functionalAreaInput = $("#fu-area");
      if (functionalAreaInput && !functionalAreaInput.reportValidity()) return;
      try {
        state.cataloguePreview = window.facadeView.snapshot();
        state.cataloguePreviewView = window.facadeView.thumbnailView();
      } catch (error) {
        console.error("Could not capture catalogue thumbnail", error);
        alert(`${t("catalogueThumbnailError")}: ${error.message}`);
        return;
      }
      const source = state.catalogue.find((item) => item.id === (state.catalogueEditingId ?? state.solutionCatalogueId));
      state.catalogueEditingId = source?.id ?? null;
      state.catalogueSaveAs = act === "catalogue-save-as" && Boolean(source);
      state.slatsModalOpen = false;
      renderSlatsModal();
      state.catalogueModalOpen = true;
      renderCatalogueModal();
    } else if (act === "catalogue-toggle-lock") {
      const id = Number(action.dataset.catId);
      const item = state.catalogue.find((c) => c.id === id);
      if (item?.source === "excel") { alert(t("catalogueProtected")); return; }
      if (item && saveCatalogue(state.catalogue.map((entry) =>
        entry === item ? { ...entry, locked: !entry.locked } : entry))) render();
    } else if (act === "catalogue-delete") {
      if (deleteCatalogue(Number(action.dataset.catId))) render();
    } else if (act === "catalogue-restore") {
      if (restoreCatalogue(Number(action.dataset.catId))) render();
    } else if (act === "close-material-modal") {
      state.materialModalOpen = false;
      state.editingMaterialIndex = null;
      render();
    }
  }

  // Applies a row select's new value to state. Called both from the
  // delegated document.body "change" listener (which normally handles
  // every field) AND directly attached to each row <select> at creation
  // time — some browsers, for reasons never fully pinned down, fail to
  // bubble a <select>'s own "change" event up to ancestors (confirmed: a
  // listener attached directly to the select fires; an identical listener
  // on document.body for the same interaction never does — even though
  // every other element at the same DOM depth bubbles normally). Attaching
  // directly to the element sidesteps that entirely.
  function handleRowFieldChange(target, { restoreSettings = true } = {}) {
    const row = target.dataset.row;
    if (!row) return;
    const r = state.rows.find((x) => x.id === Number(row));
    const field = target.dataset.field;
    if (!r) return;
    if (["layer", "category", "materialType", "material"].includes(field)) {
      const previousTypes = facadeTypesForRows(state.rows);
      const previousWarnings = solutionRequirementWarnings();
      if (field === "material") {
        const material = target.value === "" ? null : state.materials[Number(target.value)];
        r.material = material?.material || "";
        r.country = material?.country || "";
        delete r.oneClickMaterial;
        if (material && materialsForSelection(r).filter((item) =>
          item.material === material.material && item.country === material.country).length > 1) {
          r.oneClickMaterial = material.oneClickMaterial;
        }
      } else {
        r[field] = target.value;
        if (field === "layer") r.category = "";
        if (field !== "materialType") r.materialType = "";
        r.material = "";
        r.country = "";
        delete r.oneClickMaterial;
      }
      r.quantity = null;
      r.holesPercent = r.material && state.shading.type === "continuous" && isShadingMaterial(r) ? CONTINUOUS_SHADING_HOLES : 0;
      r.thickness = null;
      r.shadingReferenceThickness = null;
      r.conversionInputs = {};
      r.reinforcedConcreteInputs = {};
      r.gwpPerDeclaredUnitOverride = null;
      r.reinforcedConcreteApplied = null;
      if (r.material && restoreSettings) restoreConversionSettings(r);
      syncFacadeShares(previousTypes);
      const selected = field === "material" && rowDerived(r).material;
      state.carbonAlertRowId = selected && needsCarbonAlert(selected) ? r.id : null;
      showNewSupportWarnings(previousWarnings);
      saveCalculatorDraft();
    }
    // Deferred: rebuilding the <select> that just fired this "change"
    // event (synchronously, inside its own event handler) can leave some
    // browsers' native dropdown in a broken state for the *next* click.
    // Letting the current event finish first avoids that.
    setTimeout(render, 0);
  }

  function onChange(e) {
    if (e.target.id === "calculator-material-class") {
      state.calculatorMaterialClass = e.target.value;
      render();
      $("#calculator-material-class")?.focus();
      return;
    }
    if (e.target.id === "catalogue-sort") {
      state.catalogueSort = e.target.value;
      render();
      return;
    }
    if (e.target.id === "comparison-reference") {
      state.comparisonReference = Number(e.target.value);
      render();
      return;
    }
    if (e.target.dataset?.catTitle != null) {
      if (!renameCatalogue(Number(e.target.dataset.catTitle), e.target.value)) {
        e.target.value = e.target.defaultValue;
      }
      return;
    }
    if (e.target.id === "solution-title") {
      const title = e.target.value.trim();
      const source = state.catalogue.find((item) => item.id === state.solutionCatalogueId);
      if (source && source.source !== "excel" && !source.locked) {
        if (!renameCatalogue(state.solutionCatalogueId, title)) e.target.value = state.solutionTitle;
      }
      else {
        state.solutionTitle = title;
        saveCalculatorDraft();
      }
      return;
    }
    if (e.target.id === "shading-orientation") {
      if (!["horizontal", "vertical","both"].includes(e.target.value)) return;
      const old = state.shading.orientation || "horizontal";
      if (old !== "both") state.shading[old] = {
        depth:state.shading.depth, spacing:state.shading.spacing, angle:state.shading.angle === undefined ? 0 : state.shading.angle,
      };
      for (const direction of ["horizontal","vertical"]) {
        if (!state.shading[direction]) state.shading[direction] = {depth:null,spacing:null,angle:0};
      }
      state.shading.orientation = e.target.value;
      if (e.target.value !== "both") Object.assign(state.shading,state.shading[e.target.value]);
      render();
      $("#shading-orientation")?.focus();
      return;
    }
    if (e.target.id === "shading-type") {
      if (e.target.value === "continuous" && state.shading.type !== "continuous") {
        state.facadeShares.Shading = CONTINUOUS_SHADING_COVERAGE;
        for (const row of state.rows) {
          if (isShadingMaterial(row)) row.holesPercent = CONTINUOUS_SHADING_HOLES;
        }
      }
      state.shading.type = e.target.value;
      state.convModalRowId = null;
      render();
      $("#shading-type")?.focus();
      return;
    }
    const filter = e.target.dataset.dbFilter;
    if (filter) {
      state.databaseFilters[filter] = e.target.value;
      if (filter === "layer") state.databaseFilters.category = "";
      if (filter === "layer" || filter === "category") state.databaseFilters.materialType = "";
      render();
      return;
    }
    // Row selects are handled by a listener attached directly to each
    // <select> (see handleRowFieldChange) rather than here, since bubbling
    // to document.body has been unreliable for them in some browsers.
    if (e.target.id === "catalogue-import-input") {
      importCatalogue(e.target.files[0]);
      e.target.value = "";
    }
    if (e.target.dataset && e.target.dataset.action === "catalogue-change-image") {
      const file = e.target.files[0];
      if (!file) return;
      const id = Number(e.target.dataset.catId);
      const item = state.catalogue.find((c) => c.id === id);
      if (!item || item.locked || item.source === "excel") return;
      processAndStoreImage(file).then((url) => {
        if (saveCatalogue(state.catalogue.map((entry) =>
          entry === item ? { ...entry, imageUrl: url, thumbnailView: undefined } : entry))) render();
      }).catch((err) => {
        console.error("Image error", err);
        alert(`${t("catalogueSaveError")}: ${err.message}`);
      });
    }
  }

  function onInput(e) {
    if (e.target.dataset.shadingField || e.target.dataset.shadingSlider) {
      const sliderInput = !!e.target.dataset.shadingSlider;
      const field = e.target.dataset.shadingField || e.target.dataset.shadingSlider;
      const rawValue = e.target.valueAsNumber;
      const value = sliderInput ? Number((Math.round(rawValue/(field === "angle" ? 5 : 0.05))*(field === "angle" ? 5 : 0.05)).toFixed(2)) : rawValue;
      const step = field === "angle" ? 5 : 0.05;
      const onStep = Math.abs(value/step-Math.round(value/step)) < 1e-8;
      const valid = Number.isFinite(value) && onStep && (field === "angle" ? Math.abs(value) <= 90 : value > 0 && value <= 5);
      const direction = e.target.dataset.shadingDirection || state.shading.orientation || "horizontal";
      if (state.shading.orientation === "both") state.shading[direction][field] = valid ? value : null;
      else {
        state.shading[field] = valid ? value : null;
        if (state.shading[direction]) state.shading[direction][field] = valid ? value : null;
      }
      e.target.setCustomValidity(valid ? "" : t("shadingGeometryRequired"));
      e.target.setAttribute("aria-invalid", String(!valid));
      const number = $(`[data-shading-direction="${direction}"][data-shading-field="${field}"]`);
      const slider = $(`[data-shading-direction="${direction}"][data-shading-slider="${field}"]`);
      if (number && slider) {
        if (e.target === slider) {
          number.value = value.toFixed(2);
          number.setCustomValidity("");
          number.setAttribute("aria-invalid","false");
        } else if (valid) {
          slider.value = String(value);
        }
      }
      updateTotalsDisplay();
      return;
    }
    if (e.target.hasAttribute("data-shading-thickness") || e.target.hasAttribute("data-shading-reference")) {
      const referenceInput = e.target.hasAttribute("data-shading-reference");
      const card = e.target.closest(".conv-card");
      const pendingThickness = referenceInput && card ? $("[data-shading-thickness]",card).valueAsNumber : null;
      const row = state.rows.find((row) => row.id === Number(e.target.dataset[referenceInput ? "shadingReference" : "shadingThickness"]));
      if (!row) return;
      const value = e.target.valueAsNumber;
      let error;
      if (referenceInput) {
        error = Number.isFinite(value) && value > 0 ? null : "shadingThicknessReferenceRequired";
        if (!error) { row.shadingReferenceThickness = value; saveConversionSettings(row); updateTotalsDisplay(); }
      } else error = setRowThickness(row,value);
      e.target.setCustomValidity(error ? t(error) : "");
      e.target.setAttribute("aria-invalid",String(!!error));
      const note = $(`[data-shading-thickness-error="${row.id}"]`);
      if (note) { note.hidden = !error; note.textContent = error ? t(error) : ""; }
      if (card) {
        if (referenceInput && !error) {
          const thickness = $("[data-shading-thickness]",card);
          error = setRowThickness(row,pendingThickness);
          thickness.setCustomValidity(error ? t(error) : "");
          thickness.setAttribute("aria-invalid",String(!!error));
        }
        updateShadingThicknessResult(card,row,error);
      }
      return;
    }
    if (e.target.hasAttribute("data-thermal-thickness")) {
      window.thermalUI.editThickness(e.target);
      return;
    }
    if (e.target.id === "db-search") {
      state.databaseFilters.search = e.target.value;
      updateDatabaseRows();
      return;
    }
    const row = e.target.dataset.row;
    if (row) {
      const r = state.rows.find((x) => x.id === Number(row));
      if (!r) return;
      const field = e.target.dataset.field;
      if (field === "holesPercent") {
        const value = e.target.valueAsNumber;
        const valid = Number.isFinite(value) && value >= 0 && value <= 100;
        e.target.setCustomValidity(valid ? "" : t("shadingHolesInvalid"));
        e.target.setAttribute("aria-invalid", String(!valid));
        const error = $(`[data-row-holes-error="${r.id}"]`);
        if (error) { error.hidden = valid; error.textContent = valid ? "" : t("shadingHolesInvalid"); }
        if (!valid) return;
        r.holesPercent = value;
        updateTotalsDisplay();
        updateWarningsDisplay();
        return;
      }
      if (field === "quantity") {
        if (rowDerived(r).material?.unit === "m2" || isSlattedShading(rowDerived(r).material)) {
          state.calculatorNotice = "quantityM2Fixed";
          e.target.value = String(rowDerived(r).quantity ?? "");
          updateQuantityInput(r);
          updateWarningsDisplay();
          return;
        }
        r.quantity = e.target.value === "" && !e.target.validity.badInput ? null : e.target.valueAsNumber;
      }
      updateTotalsDisplay();
      return;
    }
    if (e.target.id === "fu-area") {
      const valid = setFunctionalUnitArea(e.target.valueAsNumber);
      e.target.setCustomValidity(valid ? "" : t("functionalUnitInvalid"));
      state.functionalUnitError = valid ? "" : "functionalUnitInvalid";
      e.target.setAttribute("aria-invalid", String(!valid));
      if (!valid) { updateWarningsDisplay(); return; }
      for (const row of state.rows) {
        const input = $(`[data-row="${row.id}"][data-field="quantity"]`);
        if (input) input.value = row.quantity == null ? "" : input.type === "button" ? fmt(row.quantity, 4) : String(row.quantity);
      }
      updateTotalsDisplay();
      if (state.convModalRowId != null) renderConversionModal();
      return;
    }
    if (e.target.dataset.facadeShare) {
      const layer = e.target.dataset.facadeShare;
      const valid = setFacadeShare(layer, e.target.valueAsNumber);
      state.facadeShareError = valid ? "" : "facadeShareInvalid";
      e.target.setCustomValidity(valid ? "" : t("facadeShareInvalid"));
      e.target.setAttribute("aria-invalid", String(!valid));
      if (!valid) { updateWarningsDisplay(); return; }
      for (const other of facadeTypesForRows(state.rows)) {
        const input = $(`[data-facade-share="${other}"]`);
        if (input && input !== e.target) {
          input.value = state.facadeShares[other];
          input.setCustomValidity("");
          input.setAttribute("aria-invalid", "false");
        }
      }
      updateTotalsDisplay();
      return;
    }
    if (e.target.id === "total-facade-area") {
      state.totalFacadeArea = e.target.valueAsNumber;
      updateTotalsDisplay();
      return;
    }
    if (e.target.hasAttribute("data-conv-field")) {
      const card = e.target.closest(".conv-card");
      const row = state.rows.find((item) => item.id === Number(card.dataset.rowId));
      const def = CONVERSION_DEFS.find((d) => String(d.id) === card.dataset.conv);
      if (row) {
        const error = setRowConversionInput(row, def.id, e.target.dataset.convField, e.target.valueAsNumber);
        e.target.setCustomValidity(error ? t(error) : "");
        const note = $("[data-conv-input-error]", card);
        const invalidInput = $all("[data-conv-field]", card).some((input) => !input.validity.valid);
        note.hidden = !error && !invalidInput;
        note.textContent = error || invalidInput ? t(error || "conversionInputInvalid") : "";
        if (error) { updateConversionResult(card, def); return; }
      }
      updateConversionResult(card, def);
      updateTotalsDisplay();
      if (def.id === 8) {
        const dependentCard = $(`#conv-modal-overlay .conv-card[data-row-id="${card.dataset.rowId}"][data-conv="9"]`);
        const dependentDef = CONVERSION_DEFS.find((conversion) => conversion.id === 9);
        if (dependentCard) updateConversionResult(dependentCard, dependentDef);
      }
      return;
    }
    if (e.target.hasAttribute("data-rc-field")) {
      const card = e.target.closest(".conv-card");
      const row = state.rows.find((item) => item.id === Number(card.dataset.rowId));
      if (row) {
        const error = setRowThickness(row, e.target.valueAsNumber);
        e.target.setCustomValidity(error ? t(error) : "");
        const note = $("[data-conv-input-error]", card);
        note.hidden = !error;
        note.textContent = error ? t(error) : "";
        if (error) {
          card._lastResult = null;
          $("[data-action='apply-rc-result']", card).disabled = true;
          return;
        }
      }
      updateReinforcedConcreteResult(card, window.i18n.getLang());
      updateTotalsDisplay();
      return;
    }
    if (e.target.dataset.materialChoice || e.target.dataset.materialCustom) {
      updateMaterialIdentity(e.target.form, e.target, Boolean(e.target.dataset.materialChoice));
      return;
    }
  }

  function updateTotalsDisplay(refreshThermal = true) {
    if (state.activeTab !== "calculator") return;
    saveCalculatorDraft();
    updateShadingDisplay();
    const { derivedRows } = grandTotals();
    const gwpContributions = rowGwpContributions(derivedRows);
    const topContributors = topGwpContributors(gwpContributions);
    for (const [id, { className, title }] of Object.entries(fireResultDetails(derivedRows))) {
      const value = $(`#${id}`);
      if (value) {
        value.textContent = className || "—";
        value.className = `fire-badge fire-grade-${className || "unknown"}`;
        value.title = title;
      }
    }
    renderFireModal();
    state.rows.forEach((row, index) => {
      updateQuantityInput(row);
      const d = derivedRows[index];
      const shadingThickness = $(`[data-shading-thickness="${row.id}"]`);
      if (shadingThickness && shadingThickness !== document.activeElement) shadingThickness.value = d.thickness ?? "";
      const a1a3Cell = $(`[data-row-a1a3="${row.id}"]`);
      const gwpCell = $(`[data-row-gwp="${row.id}"]`);
      if (gwpCell) gwpCell.textContent = fmt(d.gwpPerDeclaredUnit);
      if (a1a3Cell) a1a3Cell.textContent = fmt(state.functionalUnitArea > 0 && d.gwpA1A3 != null ? d.gwpA1A3 / state.functionalUnitArea : null);
      const contributionCell = $(`[data-row-gwp-contribution="${row.id}"]`);
      if (contributionCell) {
        contributionCell.innerHTML = gwpContributionContent(gwpContributions[index], topContributors.get(index));
        contributionCell.classList.toggle("gwp-top-contributor", topContributors.has(index));
      }
      const biogenicCell = $(`[data-row-biogenic="${row.id}"]`);
      if (biogenicCell) biogenicCell.textContent = fmt(state.functionalUnitArea > 0 && d.biogenicCarbon != null ? d.biogenicCarbon / state.functionalUnitArea : null);
    });
    const totalsCard = $(".totals");
    if (totalsCard) totalsCard.replaceWith(renderProjectTotalsCard());
    const priceCard = $(".price-summary");
    if (priceCard) priceCard.replaceWith(renderPriceCard());
    renderPriceModal();
    if (refreshThermal) window.thermalUI.refresh();
    else window.thermalUI.refreshSummary();
    window.facadeView.refresh();
  }

  // Re-render without losing focus for simple numeric edits on the calculator tab.
  function renderSoft() {
    if (state.activeTab === "calculator") {
      const active = document.activeElement;
      const activeRow = active && active.dataset ? active.dataset.row : null;
      const activeField = active && active.dataset ? active.dataset.field : null;
      const activeId = active && active.id ? active.id : null;
      const activeFacadeShare = active && active.dataset ? active.dataset.facadeShare : null;
      // For <input> elements, also save cursor position so it doesn't select all on focus.
      const cursorPos = (active && active.selectionStart != null) ? active.selectionStart : null;
      const view = $("#view");
      view.innerHTML = "";
      view.appendChild(renderCalculatorTab());
      saveCalculatorDraft();
      if (activeId || (activeRow && activeField) || activeFacadeShare) {
        const el2 = activeId
          ? $(`#${activeId}`)
          : activeFacadeShare
            ? $(`[data-facade-share="${activeFacadeShare}"]`)
            : $(`[data-row="${activeRow}"][data-field="${activeField}"]`);
        if (el2) {
          el2.focus();
          if (cursorPos != null && el2.setSelectionRange) {
            el2.setSelectionRange(cursorPos, cursorPos);
          }
        }
      }
    } else {
      render();
    }
  }

  function onSubmit(e) {
    if (e.target.id === "catalogue-folder-form") {
      e.preventDefault();
      const name = $("#catalogue-folder-name").value;
      if (state.catalogueFolderEditing == null ? createCatalogueFolder(name)
          : updateCatalogueFolder(state.catalogueFolderEditing,name)) {
        state.catalogueFolderModalOpen = false;
        state.catalogueFolderEditing = null;
        render();
        $("[data-action='catalogue-folder-create']")?.focus();
      }
      return;
    }
    if (e.target.id === "catalogue-form") {
      e.preventDefault();
      if (!requireSolutionSupports()) return;
      const title = $("#cat-title-input").value.trim();
      if (!title) { alert(t("solutionTitleRequired")); return; }
      const desc = $("#cat-desc-input").value.trim();
      const imageFile = $("#cat-image-input").files[0];
      const previous = state.catalogue.find((entry) => entry.id === state.catalogueEditingId);
      const replace = !state.catalogueSaveAs && previous && previous.source !== "excel" && !previous.locked;
      let id = Date.now();
      while (!replace && [...state.catalogue, ...state.catalogueTrash].some((entry) => entry.id === id)) id++;
      const item = {
        id: replace ? previous.id : id,
        folder: previous ? previous.folder || "" : state.catalogueManualFolder,
        ...(replace && previous.sortOrders ? { sortOrders: { ...previous.sortOrders } } : {}),
        title,
        description: desc,
        imageUrl: null,
        rows: JSON.parse(JSON.stringify(state.rows)),
        facadeShares: { ...state.facadeShares },
        shading: JSON.parse(JSON.stringify(state.shading)),
        totalFacadeArea: state.totalFacadeArea,
        functionalUnitLabel: state.functionalUnitLabel,
        functionalUnitArea: state.functionalUnitArea,
        locked: false,
      };
      const finish = (imageUrl) => {
        item.imageUrl = imageUrl || state.cataloguePreview;
        if (!imageUrl && state.cataloguePreviewView) item.thumbnailView = state.cataloguePreviewView;
        const catalogue = replace ? state.catalogue.map((entry) => entry.id === previous.id ? item : entry) : [...state.catalogue,item];
        if (!saveCatalogue(catalogue)) return;
        state.solutionTitle = item.title;
        state.solutionCatalogueId = item.id;
        state.catalogueModalOpen = false;
        state.catalogueSaveAs = false;
        state.catalogueEditingId = null;
        state.cataloguePreview = null;
        state.cataloguePreviewView = null;
        state.catalogueFamily = "";
        state.activeTab = "catalogue";
        render();
      };
      if (imageFile) {
        processAndStoreImage(imageFile).then(finish).catch((err) => {
          console.error("Image error", err);
          alert(`${t("catalogueSaveError")}: ${err.message}`);
        });
      } else {
        finish(null);
      }
      return;
    }
    if (e.target.id === "material-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      for (const key of REQUIRED_MATERIAL_FIELDS) {
        const value = fd.get(key)?.trim();
        if (!value || key === "editableThickness" && !["on", "off"].includes(value)) {
          alert(`${Object.fromEntries(MATERIAL_COLUMNS)[key]}: ${t("dbRequiredField")}`);
          return;
        }
      }
      const previous = state.editingMaterialIndex >= 0 ? state.materials[state.editingMaterialIndex] : {};
      const record = { ...previous };
      for (const key of MATERIAL_FIELDS) {
        if (key === "editableThickness") {
          record[key] = fd.get(key) === "on";
        } else if (key === "pricePerDeclaredUnit") {
          const value = (fd.get(key) || "").trim();
          record[key] = value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : value;
        } else if (NUMERIC_MATERIAL_FIELDS.includes(key)) {
          const v = key === "defaultThickness" ? fd.get(key).trim() : fd.get(key);
          if (typeof previous[key] === "string" && v === previous[key] && !Number.isFinite(Number(v)) ||
              v === "X" && ["defaultThickness", "density"].includes(key) ||
              key === "sharePerM2" && /^[xX]$/.test(v)) {
            record[key] = v;
          } else if (v === "") {
            record[key] = null;
          } else if (Number.isFinite(Number(v))) {
            record[key] = Number(v);
            if (key === "sharePerM2" && (record[key] < 0 || record[key] > 100)) {
              alert(`${Object.fromEntries(MATERIAL_COLUMNS)[key]}: ${t("dbInvalidNumber")}`);
              return;
            }
            if (key === "windowUValue" && record[key] <= 0) {
              alert(t("thermalUwMissing"));
              return;
            }
          } else {
            alert(`${Object.fromEntries(MATERIAL_COLUMNS)[key]}: ${t("dbInvalidNumber")}`);
            return;
          }
        } else {
          const value = REQUIRED_MATERIAL_FIELDS.includes(key) ? fd.get(key).trim() : fd.get(key) || "";
          record[key] = value === "" && previous[key] === null ? null : value;
        }
      }
      record.conversionNumbers = (fd.get("conversionNumbers") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number);
      record.assumptionNote = (fd.get("assumptionNote") || "").trim() || null;
      const identityChanged = record.material !== previous.material || record.country !== previous.country;
      if (state.editingMaterialIndex === -1 && !record.lookupKey ||
          identityChanged && record.lookupKey === `${previous.material}|${previous.country || ""}`) {
        record.lookupKey = `${record.material}|${record.country || ""}`;
      }

      if (!storeLocalMaterial(state.editingMaterialIndex, record)) return;
      state.editingMaterialIndex = null;
      state.materialModalOpen = false;
      render();
    }
  }

  async function portableCatalogue() {
    const entries = JSON.parse(JSON.stringify(state.catalogue.filter((item) => item.source !== "excel")));
    for (const entry of entries) {
      if (!entry.imageUrl || entry.imageUrl.startsWith("data:")) continue;
      const response = await fetch(entry.imageUrl);
      if (!response.ok) throw new Error(`${entry.title}: HTTP ${response.status}`);
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error(`${entry.title}: ${t("catalogueImageInvalid")}`);
      entry.imageUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
    return entries;
  }

  async function downloadCatalogue() {
    try {
      // Open the picker before asynchronous image reads consume the user gesture.
      const handle = "showSaveFilePicker" in window ? await window.showSaveFilePicker({
        suggestedName: "my-facade-catalogue.json",
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      }) : null;
      const text = JSON.stringify(await portableCatalogue(), null, 2);
      if (handle) {
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
      } else {
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "my-facade-catalogue.json";
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error("Could not export catalogue", error);
      alert(`${t("catalogueExportError")}: ${error.message}`);
    }
  }

  function mergeImportedCatalogue(data) {
    validateCatalogue(data);
    const entries = [...state.catalogue];
    const content = ({ id, source, sourceVersion, sourceSheet, sourceRow, sortOrders, folder, ...item }) => JSON.stringify(item);
    let nextId = Math.max(Date.now(), ...entries.map((item) => item.id), ...state.catalogueTrash.map((item) => item.id)) + 1;
    for (const item of data.filter((entry) => entry.source !== "excel")) {
      if (entries.some((entry) => entry.source !== "excel" && content(entry) === content(item))) continue;
      const { source, sourceVersion, sourceSheet, sourceRow, deletedAt, ...imported } = item;
      if ([...entries, ...state.catalogueTrash].some((entry) => entry.id === imported.id)) imported.id = nextId++;
      entries.push(imported);
    }
    const added = entries.length - state.catalogue.length;
    return saveCatalogue(entries) ? added : null;
  }

  function importCatalogue(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const added = mergeImportedCatalogue(data);
        if (added === null) return;
        render();
        alert(`${t("catalogueImportSuccess")} ${added}`);
      } catch (err) {
        alert(`${t("catalogueImportError")}: ${err.message}`);
      }
    };
    reader.onerror = () => alert(`${t("catalogueImportError")}: ${reader.error?.message || file.name}`);
    reader.readAsText(file);
  }

  // ---------- Init ----------
  async function init() {
    window.facadeView.configure({ state, t, fmt, rowDerived });
    window.thermalUI.configure({ state, t, el, fmt, escapeHtml, rowDerived, updateTotalsDisplay, setRowThickness, updateWarningsDisplay });
    document.documentElement.lang = window.i18n.getLang();
    loadCategoryPalette();
    await loadData();
    await loadBundledCatalogue();
    restoreCalculatorDraft();
    attachEvents();
    render();
    localStorage.setItem(VISITED_KEY, "1");
  }

  init();
})();
