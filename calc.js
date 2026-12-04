// Calculation engine — direct port of the formulas found in the original
// workbook (Calculator + Conversions + Lists sheets). Pure functions, no DOM.
(function (global) {
  function findMaterial(materials, name, country, selection = {}) {
    const matches = materials.filter((m) => m.material === name && (m.country || "") === (country || "") &&
      ["layer", "category", "materialType", "oneClickMaterial"].every((key) => !selection[key] || m[key] === selection[key]));
    return matches.length === 1 ? matches[0] : null;
  }

  // Mirrors Calculator!N9 for kg/m2/m3 when density is available. Unlike
  // the workbook, use known mass per declared unit when density is missing
  // (or the unit is m/unit) so A4 can be estimated from the available data.
  function massPerFunctionalUnit(material, qty, thickness) {
    if (!material) return null;
    const { unit, density, massPerUnit } = material;
    if (unit === "kg") return qty;
    if (unit === "m2") {
      if (thickness != null && density != null) return qty * thickness * density;
      return massPerUnit != null ? qty * massPerUnit : null;
    }
    if (unit === "m3") {
      if (density == null) return null;
      return qty * density;
    }
    if (massPerUnit != null) return qty * massPerUnit;
    return null;
  }

  function gwpA1A3(material, qty) {
    if (!material || material.gwpPerDeclaredUnit == null) return null;
    return material.gwpPerDeclaredUnit * qty;
  }

  function parsePrice(value, declaredUnit) {
    if (value == null || ["", "x", "-", "n/a"].includes(String(value).trim().toLowerCase())) {
      return { value: null, unit: null, error: "priceUnavailable" };
    }
    const text = String(value).trim().replace(/\u00a0/g, " ").replace(/²/g, "2").replace(/³/g, "3");
    const match = text.match(/^(\d+(?:[.,]\d+)?)\s*(?:€\s*\/\s*([^\s]+))?$/);
    if (!match) return { value: null, unit: null, error: "priceInvalid" };
    const amount = Number(match[1].replace(",", "."));
    const unit = (match[2] || declaredUnit || "").toLowerCase().replace(/\^([23])/, "$1");
    const error = !Number.isFinite(amount) ? "priceInvalid"
      : !["m2", "m3", "kg", "unit", "m"].includes(unit) ? "priceUnitUnsupported" : null;
    return { value: amount, unit, error };
  }

  function priceQuantity(material, quantity, priceUnit, density = material.density) {
    if (!(Number.isFinite(quantity) && quantity >= 0)) return null;
    if (priceUnit === material.unit) return quantity;
    const positive = (value) => Number.isFinite(value) && value > 0;
    let ratio;
    if (material.unit === "m3" && priceUnit === "kg") ratio = positive(density) ? density : null;
    else if (material.unit === "kg" && priceUnit === "m3") ratio = positive(density) ? 1 / density : null;
    else {
      // Area prices refer to the database's reference product thickness, just as its EPD does.
      const thickness = positive(material.defaultThickness) ? material.defaultThickness : null;
      const mass = thickness && positive(density) ? conversions[3]({ thickness, density })
        : positive(material.massPerUnit) ? material.massPerUnit : null;
      const reference = { m2: 1, m3: thickness, kg: mass };
      ratio = positive(reference[material.unit]) && positive(reference[priceUnit])
        ? reference[priceUnit] / reference[material.unit] : null;
    }
    const result = ratio == null ? null : quantity * ratio;
    return Number.isFinite(result) && result >= 0 ? result : null;
  }

  function gwpA4(massKg, distanceKm, transportFactor) {
    if (massKg == null || distanceKm == null || transportFactor == null) return null;
    return (massKg / 1000) * distanceKm * transportFactor;
  }

  function transportFactorFor(transportFactors, mode) {
    const row = transportFactors.find((f) => f.mode === mode);
    return row ? row.emissionFactorKgCO2ePerTonKm : null;
  }

  // --- The 9 numbered unit conversions from the "Conversions" sheet ---
  // Each returns the quantity to paste into "Quantity per functional unit".
  function slatSystems(shading) {
    const directions = shading.orientation === "both" ? ["horizontal","vertical"] : [shading.orientation || "horizontal"];
    return directions.map((orientation) => {
      const settings = shading.orientation === "both" ? shading[orientation] || {} : shading;
      return { orientation, depth:settings.depth, spacing:settings.spacing,
        angle:settings.angle === undefined ? 0 : settings.angle };
    });
  }

  function slatGeometry(shading) {
    const systems = slatSystems(shading);
    if (systems.some((s) => !["horizontal","vertical"].includes(s.orientation) ||
        !Number.isFinite(s.depth) || s.depth <= 0 || !Number.isFinite(s.spacing) || s.spacing <= 0 ||
        !Number.isFinite(s.angle) || (shading.depthMode === "real" ? Math.abs(s.angle) > 90 : Math.abs(s.angle) >= 90))) return null;
    const geometry = systems.map((s) => ({...s, realDepth:shading.depthMode === "real" ? s.depth : s.depth/Math.cos(s.angle*Math.PI/180)}));
    return geometry.every((s) => Number.isFinite(s.realDepth/s.spacing)) ? geometry : null;
  }

  function slatAreaRatio(shading) {
    const systems = slatGeometry(shading);
    if (!systems) return null;
    const ratio = systems.reduce((sum,s) => sum+s.realDepth/s.spacing,0);
    return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
  }

  function realSlatSettings(shading) {
    const result = JSON.parse(JSON.stringify(shading));
    if (result.depthMode === "real") return result;
    for (const settings of [result,result.horizontal,result.vertical].filter(Boolean)) {
      const angle = settings.angle === undefined ? 0 : settings.angle;
      if (Number.isFinite(settings.depth) && Number.isFinite(angle) && Math.abs(angle) < 90) {
        settings.depth /= Math.cos(angle*Math.PI/180);
      }
    }
    result.depthMode = "real";
    return result;
  }

  const conversions = {
    // 1. m3 -> functional unit (thickness * unit conversion, GWP applied elsewhere)
    1: ({ thickness }) => thickness,

    // 2. per-unit systems (e.g. curtain wall): GWP/unit divided by area served
    2: ({ areaServedByUnit }) => (areaServedByUnit ? 1 / areaServedByUnit : null),

    // 3. kg -> functional unit: mass per m2 = thickness * density
    3: ({ thickness, density }) => (thickness != null && density != null ? thickness * density : null),

    // 4. bricks: units per functional unit = 1 / (length * height)
    4: ({ length, height }) => (length && height ? 1 / (length * height) : null),

    // 5. kg/m structural steel: kg per m2 = (kg/m) * (m of steel per m2)
    5: ({ kgPerMetre, metrePerM2 }) => (kgPerMetre != null && metrePerM2 != null ? kgPerMetre * metrePerM2 : null),

    // 6. blocks placed vertically: units per functional unit = 1 / (length * height)
    6: ({ length, height }) => (length && height ? 1 / (length * height) : null),

    // 7. window frames: declared frame length per functional area
    7: ({ windowHeight, windowWidth }) => {
      if (!windowHeight || !windowWidth) return null;
      const area = windowHeight * windowWidth;
      const perimeter = 2 * (windowHeight + windowWidth);
      return perimeter / area;
    },

    // Legacy depth/spacing inputs are perpendicular; inclined systems retain projected depth.
    8: (values) => values.orientation === "both" || values.angle !== undefined
      ? slatAreaRatio(values) : values.spacing ? values.depth / values.spacing : null,

    // 9. combined panel system (kg declared unit): kg/m2 of facade = (kg/m2 of panel) * panel area per m2
    9: ({ kgPerM2Panel, panelAreaPerM2 }) => (kgPerM2Panel != null && panelAreaPerM2 != null ? kgPerM2Panel * panelAreaPerM2 : null),
  };

  // Reinforced concrete special case (Conversions sheet "Reinforced Concrete conversion")
  function reinforcedConcrete({ thickness, density, steelSharePercent, steelGwpPerKg, concreteGwpPerM3, concreteGwpPerM2 }) {
    const concreteMassPerM2 = thickness * density;
    const steelMassPerM2 = concreteMassPerM2 * (steelSharePercent / 100);
    const steelGwp = steelMassPerM2 * steelGwpPerKg;
    const concreteGwp = concreteGwpPerM2 ?? thickness * concreteGwpPerM3;
    return {
      concreteMassPerM2,
      steelMassPerM2,
      steelGwp,
      concreteGwp,
      totalGwpPerM2: concreteGwp + steelGwp,
    };
  }

  const categoryColors = new Map([
    ["insulation", "#44a35b"], ["exterior finish", "#737e8b"], ["interior finish", "#cfad70"],
    ["main layer", "#b86036"], ["glazing", "#27a9db"], ["window frame", "#7453b8"],
    ["curtain wall system", "#426dd9"], ["curtain wall moullions and transoms", "#426dd9"],
    ["curtain wall other elements", "#167b87"], ["air gap", "#c5e0dc"], ["treatment", "#9dba32"],
    ["shading", "#a93205"], ["substructure", "#d94c8e"], ["substructure heavy facade", "#b52b72"],
    ["substructure light facade", "#e66ca1"], ["substructure heavy shading", "#962f74"],
    ["substructure light shading", "#f398bc"],
  ]);
  let customCategoryColors = {};

  function normalizeHexColor(value) {
    const text = typeof value === "string" ? value.trim() : "";
    return /^#?[0-9a-f]{6}$/i.test(text) ? `#${text.replace(/^#/,"").toLowerCase()}` : null;
  }

  function setCategoryPalette(palette) {
    customCategoryColors = Object.fromEntries(Object.entries(palette).map(([category,value]) => {
      const color = normalizeHexColor(value);
      if (!color) throw new Error(`Invalid HEX color: ${category}`);
      return [category.trim().toLowerCase(),color];
    }));
  }

  function categoryColor(category) {
    const key = String(category ?? "").trim().toLowerCase();
    if (!key) return "#94a3b8";
    if (Object.hasOwn(customCategoryColors,key)) return customCategoryColors[key];
    if (categoryColors.has(key)) return categoryColors.get(key);
    let hash = 0;
    for (const char of key) hash = Math.imul(31, hash) + char.codePointAt(0) | 0;
    return `#${((hash & 0x7f7f7f) | 0x404040).toString(16).padStart(6, "0")}`;
  }

  global.calc = {
    categoryColor,
    normalizeHexColor,
    setCategoryPalette,
    findMaterial,
    massPerFunctionalUnit,
    gwpA1A3,
    parsePrice,
    priceQuantity,
    gwpA4,
    transportFactorFor,
    conversions,
    reinforcedConcrete,
    slatSystems,
    slatGeometry,
    slatAreaRatio,
    realSlatSettings,
  };
})(window);
