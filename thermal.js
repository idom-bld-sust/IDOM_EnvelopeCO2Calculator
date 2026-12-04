(function (global) {
  const CTE_SOURCE = "https://www.codigotecnico.org/pdf/Documentos/HE/DBHE.pdf";
  const METHOD_SOURCE = "https://www.codigotecnico.org/pdf/Documentos/HE/DA-DB-HE-1-Calculo_de_parametros_caracteristicos.pdf";
  // DB-HE (14 June 2022), table 3.1.1.a-HE1: ordinary exterior walls and windows.
  const LIMITS = {
    alpha: { wall: 0.80, window: 3.2 }, A: { wall: 0.70, window: 2.7 },
    B: { wall: 0.56, window: 2.3 }, C: { wall: 0.49, window: 2.1 },
    D: { wall: 0.41, window: 1.8 }, E: { wall: 0.37, window: 1.8 },
  };
  // Upper altitude bounds (metres above sea level), DB-HE annex B.
  const PROVINCES = {
    "Albacete": [[450, "C3"], [950, "D3"], [null, "E1"]],
    "Alicante/Alacant": [[250, "B4"], [700, "C3"], [null, "D3"]],
    "Almería": [[100, "A4"], [250, "B4"], [400, "B3"], [800, "C3"], [null, "D3"]],
    "Araba/Álava": [[600, "D1"], [null, "E1"]],
    "Asturias": [[50, "C1"], [550, "D1"], [null, "E1"]],
    "Ávila": [[550, "D2"], [850, "D1"], [null, "E1"]],
    "Badajoz": [[400, "C4"], [450, "C3"], [null, "D3"]],
    "Balears, Illes": [[250, "B3"], [null, "C3"]],
    "Barcelona": [[250, "C2"], [450, "D2"], [750, "D1"], [null, "E1"]],
    "Bizkaia": [[250, "C1"], [null, "D1"]],
    "Burgos": [[600, "D1"], [null, "E1"]],
    "Cáceres": [[600, "C4"], [1050, "D3"], [null, "E1"]],
    "Cádiz": [[150, "A3"], [450, "B3"], [600, "C3"], [850, "C2"], [null, "D2"]],
    "Cantabria": [[150, "C1"], [650, "D1"], [null, "E1"]],
    "Castellón/Castelló": [[100, "B3"], [500, "C3"], [600, "D3"], [1000, "D2"], [null, "E1"]],
    "Ceuta": [[null, "B3"]],
    "Ciudad Real": [[450, "C4"], [500, "C3"], [null, "D3"]],
    "Córdoba": [[150, "B4"], [550, "C4"], [null, "D3"]],
    "Coruña, A": [[200, "C1"], [null, "D1"]],
    "Cuenca": [[800, "D3"], [1050, "D2"], [null, "E1"]],
    "Gipuzkoa": [[400, "D1"], [null, "E1"]],
    "Girona": [[100, "C2"], [600, "D2"], [null, "E1"]],
    "Granada": [[50, "A4"], [350, "B4"], [600, "C4"], [800, "C3"], [1300, "D3"], [null, "E1"]],
    "Guadalajara": [[950, "D3"], [1000, "D2"], [null, "E1"]],
    "Huelva": [[50, "A4"], [150, "B4"], [350, "B3"], [800, "C3"], [null, "D3"]],
    "Huesca": [[200, "C3"], [400, "D3"], [700, "D2"], [null, "E1"]],
    "Jaén": [[350, "B4"], [750, "C4"], [1250, "D3"], [null, "E1"]],
    "León": [[null, "E1"]],
    "Lleida": [[100, "C3"], [600, "D3"], [null, "E1"]],
    "Lugo": [[500, "D1"], [null, "E1"]],
    "Madrid": [[500, "C3"], [950, "D3"], [1000, "D2"], [null, "E1"]],
    "Málaga": [[100, "A3"], [300, "B3"], [700, "C3"], [null, "D3"]],
    "Melilla": [[null, "A3"]],
    "Murcia": [[100, "B3"], [550, "C3"], [null, "D3"]],
    "Navarra": [[100, "C2"], [350, "D2"], [600, "D1"], [null, "E1"]],
    "Ourense": [[150, "C3"], [300, "C2"], [800, "D2"], [null, "E1"]],
    "Palencia": [[800, "D1"], [null, "E1"]],
    "Palmas, Las": [[350, "alpha3"], [750, "A2"], [1000, "B2"], [null, "C2"]],
    "Pontevedra": [[350, "C1"], [null, "D1"]],
    "Rioja, La": [[200, "C2"], [700, "D2"], [null, "E1"]],
    "Salamanca": [[850, "D2"], [null, "E1"]],
    "Santa Cruz de Tenerife": [[350, "alpha3"], [750, "A2"], [1000, "B2"], [null, "C2"]],
    "Segovia": [[1050, "D2"], [null, "E1"]],
    "Sevilla": [[200, "B4"], [null, "C4"]],
    "Soria": [[750, "D2"], [800, "D1"], [null, "E1"]],
    "Tarragona": [[100, "B3"], [500, "C3"], [null, "D3"]],
    "Teruel": [[450, "C3"], [500, "C2"], [1000, "D2"], [null, "E1"]],
    "Toledo": [[500, "C4"], [null, "D3"]],
    "Valencia/València": [[50, "B3"], [500, "C3"], [950, "D2"], [null, "E1"]],
    "Valladolid": [[800, "D2"], [null, "E1"]],
    "Zamora": [[800, "D2"], [null, "E1"]],
    "Zaragoza": [[200, "C3"], [650, "D3"], [null, "E1"]],
  };

  function number(value) {
    if (value == null || typeof value === "boolean" || String(value).trim() === "") return null;
    const result = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
    return Number.isFinite(result) ? result : null;
  }

  function isVentilatedGap(material) {
    return material?.layer === "Opaque" && (material.thermalRole === "ventilated-air-gap" ||
      material.material?.trim().toLowerCase() === "ventilated air gap");
  }

  function opaque(layers) {
    let resistance = 0;
    let ventilated = false;
    let included = 0;
    const details = layers.filter((layer) => layer.material?.layer === "Opaque").map((layer) => {
      let status;
      let r = null;
      const conductivity = number(layer.material.thermalConductivity);
      const thickness = number(layer.thickness);
      if (ventilated) status = "exterior";
      else if (isVentilatedGap(layer.material)) {
        ventilated = true;
        status = "gap";
      } else if (conductivity == null || conductivity <= 0) status = "missing-conductivity";
      else if (thickness == null || thickness <= 0) status = "missing-thickness";
      else {
        r = thickness / conductivity;
        if (!Number.isFinite(r)) status = "missing-thickness";
        else {
          status = "included";
          resistance += r;
          included++;
        }
      }
      return { ...layer, conductivity, thickness, resistance: r, status };
    });
    const rsi = 0.13;
    // ISO 6946: well-ventilated cavity uses the still-air outer surface resistance.
    const rse = ventilated ? rsi : 0.04;
    const totalResistance = rsi + resistance + rse;
    return {
      u: included && Number.isFinite(totalResistance) ? 1 / totalResistance : null,
      resistance: totalResistance, rsi, rse, ventilated, details,
      incomplete: details.some((layer) => layer.status.startsWith("missing-")),
    };
  }

  function glazing(layers) {
    const materials = new Map();
    for (const { material } of layers) {
      if (material?.layer !== "Transparent" || material.category?.toLowerCase() !== "glazing") continue;
      const key = JSON.stringify(["layer", "category", "materialType", "material", "country"].map((field) => material[field]));
      materials.set(key, material);
    }
    const material = materials.size === 1 ? materials.values().next().value : null;
    const uw = material ? number(material.windowUValue) : null;
    const ug = material ? number(material.thermalTransmittance ?? material.thermalConductivity) : null;
    const windowDeclared = material?.windowUValue != null;
    return { material, materials: [...materials.values()], count: materials.size, uw, ug,
      u: windowDeclared ? uw : ug, basis: material ? (windowDeclared ? "window" : "glass") : null };
  }

  function principalFireClass(material) {
    return String(material?.fireReaction || "").trim().toUpperCase().match(/^(A1|A2|[B-F])(?=$|[\s,(-])/)?.[1] || null;
  }

  const FIRE_CLASSES = ["A1", "A2", "B", "C", "D", "E", "F"];
  const FIRE_SOURCE = "https://www.codigotecnico.org/pdf/Documentos/SI/DBSI.pdf";

  function isFireGap(material) {
    // Fire screening includes all cavities; the thermal cutoff remains specific to ventilated gaps.
    return isVentilatedGap(material) ||
      material?.layer === "Opaque" && material.category?.trim().toLowerCase() === "air gap";
  }

  function fireLayers(layers) {
    const details = layers.map(({ material }, index) => {
      const gap = isFireGap(material);
      const className = gap ? null : principalFireClass(material);
      const combustible = ["B", "C", "D", "E"].includes(className);
      const protectors = [];
      // Adjacency is only a screening hint; it does not establish tested encapsulation.
      if (material?.layer === "Opaque" && (combustible || className === "F")) {
        for (const adjacent of [index - 1, index + 1]) {
          const candidate = layers[adjacent]?.material;
          const candidateClass = principalFireClass(candidate);
          if (candidate?.layer === "Opaque" && !isFireGap(candidate) && candidateClass &&
              FIRE_CLASSES.indexOf(candidateClass) < FIRE_CLASSES.indexOf(className)) {
            protectors.push({ index: adjacent, material: candidate, side: adjacent < index ? "inside" : "outside" });
          }
        }
      }
      const cavityAdjacent = !gap && material?.layer === "Opaque" &&
        [index - 1, index + 1].some((adjacent) => isFireGap(layers[adjacent]?.material));
      return { index, material, gap, className, combustible, protectors, cavityAdjacent };
    });
    return {
      details,
      hasGap: details.some((detail) => detail.gap),
      hasCurtainWall: layers.some(({ material }) => material?.layer === "Transparent" &&
        /^curtain wall\b/i.test(material.category?.trim() || "")),
      exposed: details.filter((detail) => detail.cavityAdjacent && detail.combustible),
      uncertainExposure: details.filter((detail) => detail.cavityAdjacent && (!detail.className || detail.className === "F")),
    };
  }

  function fireClass(layers) {
    const order = FIRE_CLASSES;
    let worst = -1;
    let missing = false;
    for (const { material } of layers) {
      if (!material || isFireGap(material)) continue;
      const className = principalFireClass(material);
      if (!className) missing = true;
      else worst = Math.max(worst, order.indexOf(className));
    }
    return { className: worst < 0 ? null : order[worst], missing };
  }

  function exteriorFireClass(layers) {
    const opaqueLayers = layers.filter(({ material }) => material?.layer === "Opaque");
    const gaps = opaqueLayers.flatMap(({ material }, index) => isFireGap(material) ? [index] : []);
    let exposed;
    if (gaps.length) {
      exposed = gaps.filter((index) => index > 0 && !isFireGap(opaqueLayers[index - 1].material))
        .map((index) => opaqueLayers[index - 1]);
    } else {
      const finishes = opaqueLayers.filter(({ material }) => material.category === "Exterior finish");
      exposed = finishes.length ? finishes.slice(-1) : opaqueLayers.slice(-1);
      if (!opaqueLayers.length) exposed = layers.filter(({ material }) =>
        ["Exterior finish", "Shading"].includes(material?.category));
    }
    return { ...fireClass(exposed), layers: exposed };
  }

  function openingFraction(mode, value, totalArea) {
    const amount = number(value);
    const area = number(totalArea);
    if (amount == null || amount < 0) return { fraction: null, error: "openings-required" };
    if (mode === "area") {
      if (area == null || area <= 0 || amount > area) return { fraction: null, error: "openings-area" };
      return { fraction: amount / area, error: null };
    }
    if (mode !== "percentage" || amount > 100) return { fraction: null, error: "openings-percent" };
    return { fraction: amount / 100, error: null };
  }

  function facade(uOpaque, uw, fraction) {
    if (fraction == null || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
    const wall = number(uOpaque);
    const window = number(uw);
    if (fraction < 1 && (wall == null || wall <= 0)) return null;
    if (fraction > 0 && (window == null || window <= 0)) return null;
    return (fraction < 1 ? (1 - fraction) * wall : 0) + (fraction > 0 ? fraction * window : 0);
  }

  function climateZone(province, altitude) {
    const height = number(altitude);
    if (!Object.hasOwn(PROVINCES, province) || height == null) return null;
    return PROVINCES[province].find(([upper]) => upper == null || height <= upper)[1];
  }

  function winterZone(zone) {
    return zone?.startsWith("alpha") || zone?.startsWith("\u03b1") ? "alpha" : zone?.[0];
  }

  function indicator(value, limit) {
    const u = number(value);
    if (u == null || u <= 0 || !Number.isFinite(limit) || limit <= 0) return null;
    const ratio = u / limit;
    return { ratio, percent: ratio * 100, color: ratio >= 1 ? "red" : ratio >= 0.7 ? "yellow" : "green", withinLimit: ratio <= 1 };
  }

  function cte(uOpaque, uw, fraction, zone, incomplete) {
    const limits = LIMITS[winterZone(zone)];
    if (!limits || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
    const wall = fraction < 1 ? indicator(uOpaque, limits.wall) : null;
    const window = fraction > 0 ? indicator(uw, limits.window) : null;
    const ready = (fraction === 1 || wall != null) && (fraction === 0 || window != null);
    return {
      limits, wall, window,
      reference: (1 - fraction) * limits.wall + fraction * limits.window,
      status: !ready || incomplete && fraction < 1 ? "incomplete" :
        (wall && !wall.withinLimit || window && !window.withinLimit) ? "exceeded" : "within",
    };
  }

  const normalize = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z]/g, "");
  function provinceFromAddress(address) {
    if (address?.country_code !== "es") return null;
    const aliases = {
      alava: "Araba/Álava", araba: "Araba/Álava", vizcaya: "Bizkaia", guipuzcoa: "Gipuzkoa",
      lacoruna: "Coruña, A", acoruna: "Coruña, A", coruna: "Coruña, A", orense: "Ourense",
      larioja: "Rioja, La", illesbalears: "Balears, Illes", islasbaleares: "Balears, Illes",
      laspalmas: "Palmas, Las", valencia: "Valencia/València", alicante: "Alicante/Alacant",
      castellon: "Castellón/Castelló", castellodelaplana: "Castellón/Castelló",
      comunidaddemadrid: "Madrid", regiondemurcia: "Murcia", principadodeasturias: "Asturias",
      comunidadforaldenavarra: "Navarra",
    };
    for (const value of [address.province, address.state_district, address.county, address.state, address.city]) {
      const key = normalize(value);
      if (Object.hasOwn(aliases, key) && aliases[key]) return aliases[key];
      const match = Object.keys(PROVINCES).find((province) => normalize(province) === key ||
        province.split("/").some((part) => normalize(part) === key));
      if (match) return match;
    }
    return null;
  }

  global.thermal = {
    CTE_SOURCE, METHOD_SOURCE, FIRE_SOURCE, LIMITS, PROVINCES, number, isVentilatedGap, opaque, glazing, fireClass, exteriorFireClass, fireLayers,
    openingFraction, facade, climateZone, winterZone, indicator, cte, provinceFromAddress,
  };
})(window);
