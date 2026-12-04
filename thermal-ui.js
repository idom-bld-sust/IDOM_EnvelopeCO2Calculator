(function (global) {
  const engine = global.thermal;
  let api;
  let map;
  let marker;
  let leafletPromise;
  let controller;
  let requestId = 0;
  let lastGeocodeAt = 0;
  const cache = new Map();
  const settings = {
    mode: "basic",
    province: "", altitude: null, latitude: null, longitude: null,
    countryCode: null, busy: false, notice: "", mapError: false, locationErrors: [],
    geocoder: "https://nominatim.openstreetmap.org/reverse",
    elevationService: "https://servicios.idee.es/wms-inspire/mdt",
  };
  const $ = (selector) => document.querySelector(selector);
  const tr = (key) => api.t(key);
  const html = (value) => api.escapeHtml(value);
  const fmt = (value, digits = 3) => api.fmt(value, digits);
  function layerData() {
    return api.state.rows.map((row) => {
      const derived = api.rowDerived(row);
      return { id: row.id, material: derived.material, thickness: derived.thickness };
    });
  }

  function results() {
    const layers = layerData();
    const opaque = engine.opaque(layers);
    const glazing = engine.glazing(layers);
    const totalArea = engine.number(api.state.totalFacadeArea);
    const areaValid = totalArea != null && totalArea > 0;
    const shares = api.state.facadeShares;
    const sharesValid = ["Opaque", "Transparent", "Shading"].every((key) =>
      Number.isFinite(shares[key]) && shares[key] >= 0 && shares[key] <= 100) &&
      Math.abs(shares.Opaque + shares.Transparent - 100) <= 0.1;
    const opening = sharesValid ? engine.openingFraction("percentage", shares.Transparent, totalArea)
      : { fraction: null, error: shares.Opaque === 0 && shares.Transparent === 0 ? "thermalNoFacadeParts" : "thermalSharesInvalid" };
    const uw = glazing.uw;
    const transparentU = glazing.u;
    const zone = engine.climateZone(settings.province, settings.altitude);
    const mean = areaValid ? engine.facade(opaque.u, transparentU, opening.fraction) : null;
    const comparison = areaValid && settings.mode === "cte" && !settings.busy &&
      settings.countryCode === "es" ? engine.cte(opaque.u, uw, opening.fraction, zone, opaque.incomplete) : null;
    return { opaque, opening, uw, transparentU, zone, mean, comparison, areaValid, glazing };
  }

  function warningKeys(r = results()) {
    const warnings = [];
    if (!r.areaValid) warnings.push("thermalTotalAreaInvalid");
    if (r.opening.error) warnings.push(r.opening.error);
    if (r.opening.fraction > 0 && r.glazing.count <= 1 && !(r.transparentU > 0)) warnings.push("thermalUwMissing");
    if (settings.mode === "cte" && r.opening.fraction > 0 && r.glazing.basis === "glass" && r.transparentU > 0) {
      warnings.push("thermalCteUwRequired");
    }
    if (r.glazing.count > 1) warnings.push("thermalMultipleGlazing");
    if (!r.opening.error && r.opening.fraction !== 1 && r.opaque.u == null) warnings.push("thermalNoLayers");
    if (settings.mode === "cte" && (!r.zone || settings.busy || settings.countryCode !== "es")) {
      warnings.push("thermalLocationRequired");
    }
    if (settings.mode === "cte" && settings.mapError) warnings.push("thermalMapUnavailable");
    if (settings.mode === "cte") warnings.push(...settings.locationErrors);
    if (r.comparison && r.comparison.status !== "within") warnings.push(`thermalCte-${r.comparison.status}`);
    return warnings;
  }

  function warnings(r = results()) {
    return warningKeys(r).map(tr);
  }

  function iconWarnings(r = results()) {
    return warningKeys(r).filter((key) =>
      ["thermalUwMissing", "thermalMultipleGlazing", "thermalLocationRequired"].includes(key)).map(tr);
  }

  function updateResults() {
    const r = results();
    const metric = (label, value, unit) => `<div><span>${tr(label)}</span><strong>${fmt(value)} ${unit}</strong></div>`;
    const summary = $("#thermal-summary");
    if (summary) {
      if (!$("#thermal-metrics")) summary.innerHTML = `
        <div id="thermal-metrics"></div>
        <h4>${tr("thermalLayersTitle")}</h4>
        <div class="table-wrap"><table class="thermal-layer-table">
          <thead><tr><th>${tr("material")}</th><th>λ [W/mK]</th><th>${tr("thermalThickness")} [m]</th>
            <th>R [m²K/W]</th><th>U [W/m²K]</th><th>${tr("thermalContribution")}</th><th>${tr("thermalStatus")}</th></tr></thead>
          <tbody id="thermal-layer-rows"></tbody></table></div>
        <p id="thermal-input-error" class="validation-note" role="alert" hidden></p>`;
      $("#thermal-metrics").innerHTML = `
      <div class="totals-grid">
        ${metric("thermalOpaqueU", r.opaque.u, "W/m²K")}
        ${r.glazing.count ? metric(r.glazing.basis === "window" ? "thermalWindowU" : "thermalGlassU", r.transparentU, "W/m²K") : ""}
        ${metric("thermalMeanU", r.mean, "W/m²K")}
      </div>
      `;
      const activeThickness = document.activeElement?.hasAttribute("data-thermal-thickness");
      if (!activeThickness) $("#thermal-layer-rows").innerHTML = r.opaque.details.map((layer, index) => `
        <tr class="${layer.status === "exterior" ? "thermal-exterior" : ""}" data-thermal-layer="${layer.id}">
          <td>${index + 1}. ${html(layer.material.material)}</td>
          <td>${fmt(layer.conductivity)}</td>
          <td>${engine.isVentilatedGap(layer.material) ? "—" : layer.material.unit === "m2" && !layer.material.editableThickness ? fmt(layer.thickness) : `<input type="number" min="0" step="any"
            data-thermal-thickness="${layer.id}" value="${engine.number(layer.thickness) ?? ""}"
            aria-label="${tr("thermalThickness")} · ${html(layer.material.material)}" ${layer.status === "exterior" ? "disabled" : ""}>`}</td>
          <td>${fmt(layer.resistance)}</td><td>—</td><td>${contribution(layer, r.opaque)}</td>
          <td>${tr(`thermalLayer-${layer.status}`)}</td>
        </tr>`).join("") + r.glazing.materials.map((material) => {
          const value = engine.glazing([{ material }]);
          const layer = layerData().find((item) => item.material === material);
          const weighted = r.glazing.count === 1 && r.opening.fraction != null && value.u > 0
            ? `${fmt(r.opening.fraction * value.u)} W/m²K` : "—";
          return `<tr class="thermal-glazing-row">
            <td>${html(material.material)}</td><td>—</td><td>${fmt(layer?.thickness)}</td>
            <td>—</td><td>${fmt(value.u)}</td><td>${weighted}</td>
            <td>${tr(value.basis === "window" ? "thermalWindowU" : "thermalGlassU")}</td>
          </tr>`;
        }).join("");
      else for (const layer of r.opaque.details) {
        const cells = $(`[data-thermal-layer="${layer.id}"]`)?.cells;
        if (cells) {
          cells[3].textContent = fmt(layer.resistance);
          cells[5].textContent = contribution(layer, r.opaque);
          cells[6].textContent = tr(`thermalLayer-${layer.status}`);
        }
      }
    }
    if (!$("#thermal-modal-overlay")) {
      api.updateWarningsDisplay();
      return;
    }
    $("#thermal-results").innerHTML = r.comparison ? renderComparison(r.comparison, r.mean, r)
      : `<div class="thermal-value thermal-value--calculated"><span>${tr("thermalMeanU")}</span><strong>${fmt(r.mean)} W/m²K</strong></div>
        <p class="thermal-cte-scope hint-text">${tr("thermalCteScope")}</p>`;
    const zoneText = r.zone ? r.zone.replace("alpha", "α") : "—";
    $("#thermal-zone-result").textContent = zoneText;
    $("#thermal-latitude-result").textContent = fmt(settings.latitude, 5);
    $("#thermal-longitude-result").textContent = fmt(settings.longitude, 5);
    $("#thermal-province-result").textContent = settings.province || "—";
    $("#thermal-altitude-result").textContent = `${fmt(settings.altitude, 1)} m`;
    $("#thermal-retry-location").disabled = settings.latitude == null || settings.longitude == null || settings.busy;
    api.updateWarningsDisplay();
  }

  function contribution(layer, opaque) {
    return layer.resistance != null && opaque.u != null
      ? `${fmt(100 * layer.resistance / opaque.resistance, 1)}%` : "—";
  }

  function renderComparison(comparison, mean, result) {
    const bar = (label, indicator, limit, note = "", status = "") => indicator == null ? "" : `
      <div class="thermal-indicator">
        <div class="thermal-indicator-heading"><strong>${tr(label)}</strong></div>
        ${note}
        <div class="thermal-value-grid">
          <div class="thermal-value thermal-value--calculated"><span>${tr("thermalCalculatedU")}</span><strong>${fmt(indicator.ratio * limit)} W/m²K</strong></div>
          <div class="thermal-value thermal-value--limit"><span>${tr("thermalZoneLimit")}</span><strong>${fmt(limit)} W/m²K</strong></div>
        </div>
        <div class="thermal-meter" role="progressbar" aria-label="${tr(label)}" aria-valuemin="0"
          aria-valuemax="100" aria-valuenow="${Math.min(100, indicator.percent)}"
          aria-valuetext="U = ${fmt(indicator.ratio * limit)}; ${tr("thermalZoneLimit")} = ${fmt(limit)} W/m²K">
          <span class="thermal-meter-fill thermal-${indicator.color}" style="width:${Math.min(100, indicator.percent)}%;
            ${indicator.color === "yellow" ? `background-color:hsl(${60 * (1 - indicator.ratio) / 0.3}, 80%, 48%)` : ""}"></span>
        </div>
        ${status ? `<p class="thermal-component-status">${tr(status)}</p>` : ""}
      </div>`;
    const componentStatus = (indicator) => indicator.withinLimit ? "thermalComponentWithin" : "thermalComponentExceeded";
    let opening = bar("thermalWindowU", comparison.window, comparison.limits.window, "",
      comparison.window ? componentStatus(comparison.window) : "");
    if (!comparison.window && result?.opening.fraction > 0) {
      const glass = result.glazing.basis === "glass"
        ? engine.indicator(result.transparentU, comparison.limits.window) : null;
      opening = glass ? bar("thermalGlassU", glass, comparison.limits.window)
        : `<div class="thermal-indicator"><strong>${tr("thermalWindowU")}</strong>
          <div class="thermal-value thermal-value--limit"><span>${tr("thermalZoneLimit")}</span><strong>${fmt(comparison.limits.window)} W/m²K</strong></div>
          <p class="validation-note">${tr("thermalOpeningNotAssessable")}</p></div>`;
    }
    return `<section class="thermal-comparison">
      <div class="thermal-value thermal-value--calculated"><span>${tr("thermalMeanU")}</span><strong>${fmt(mean)} W/m²K</strong></div>
      ${comparison.status === "exceeded" ? `<p class="validation-note" role="status">${tr("thermalComparison-exceeded")}</p>` : ""}
      ${bar("thermalOpaqueU", comparison.wall, comparison.limits.wall,
        `<p class="thermal-opaque-scope">${tr("thermalOpaqueOnly")}</p>`,
        result?.opaque.incomplete ? "thermalOpaquePartial" : comparison.wall ? componentStatus(comparison.wall) : "")}
      ${opening}
      <p class="thermal-cte-scope hint-text">${tr("thermalCteScope")}</p>
    </section>`;
  }

  function refresh() {
    updateResults();
  }

  function close() {
    controller?.abort();
    requestId++;
    settings.busy = false;
    if (map) map.remove();
    map = null;
    marker = null;
    $("#thermal-modal-overlay")?.remove();
    updateResults();
    $('[data-action="open-thermal-modal"]')?.focus();
  }

  function reset() {
    invalidateLocation();
    if (map) map.remove();
    map = null;
    marker = null;
    $("#thermal-modal-overlay")?.remove();
    Object.assign(settings, { mode: "basic", province: "", altitude: null, latitude: null, longitude: null,
      countryCode: null, notice: "", mapError: false, locationErrors: [] });
  }

  function open() {
    if ($("#thermal-modal-overlay")) return;
    settings.mode = "cte";
    const overlay = api.el(`
      <div class="modal-overlay" id="thermal-modal-overlay">
        <section class="modal card thermal-modal" role="dialog" aria-modal="true" aria-labelledby="thermal-title">
          <div class="modal-header"><h3 id="thermal-title">${tr("cteCompliance")}</h3>
            <button type="button" class="btn-icon" data-thermal-close aria-label="${tr("convClose")}">✕</button></div>
          <div class="modal-body">
            <div class="thermal-cte-overview">
              <div class="thermal-location-grid">
                ${[
                  ["thermalLatitude", "thermal-latitude-result"], ["thermalLongitude", "thermal-longitude-result"],
                  ["thermalProvince", "thermal-province-result"], ["thermalAltitude", "thermal-altitude-result"],
                  ["thermalZone", "thermal-zone-result"],
                ].map(([label, id]) => `<div class="thermal-value"><span>${tr(label)}</span><strong id="${id}">—</strong></div>`).join("")}
              </div>
              <section id="thermal-results" aria-live="polite"></section>
            </div>
            <section id="thermal-location">
              <p class="thermal-map-hint">${tr("thermalMapHint")}</p>
              <div id="thermal-map" role="region" aria-label="${tr("thermalLocation")}"></div>
              <p id="thermal-map-error" class="validation-note" role="alert" hidden></p>
              <button class="btn btn-small" type="button" id="thermal-retry-map" hidden>${tr("thermalRetryMap")}</button>
              <button class="btn btn-small" type="button" id="thermal-retry-location">${tr("thermalRetryLocation")}</button>
              <p id="thermal-location-status" role="status"></p>
            </section>
            <footer class="thermal-method-note">
              <p>Uglobal = Σ(Ui × Ai) / ΣAi. ${tr("thermalMethodBrief")}</p>
              <a href="https://www.iso.org/standard/65708.html" target="_blank" rel="noopener">ISO 6946</a> ·
              <a href="${engine.METHOD_SOURCE}" target="_blank" rel="noopener">DA DB-HE/1</a> ·
              <a href="${engine.CTE_SOURCE}" target="_blank" rel="noopener">CTE DB-HE1</a>
              <span class="thermal-map-credit">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> ·
                <a href="https://www.ign.es/" target="_blank" rel="noopener">IGN/IDEE</a></span>
            </footer>
          </div>
        </section>
      </div>`);
    document.body.appendChild(overlay);
    $("#thermal-location-status").textContent = settings.notice;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay || event.target.closest("[data-thermal-close]")) close();
      if (event.target.id === "thermal-retry-location") locate(settings.latitude, settings.longitude);
      if (event.target.id === "thermal-retry-map") {
        if (map) map.remove();
        map = null;
        marker = null;
        initializeMap();
      }
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
      if (event.key !== "Tab") return;
      const focusable = Array.from(overlay.querySelectorAll("button, input, select, a[href], summary, [tabindex='0']"))
        .filter((element) => !element.disabled && element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    refresh();
    initializeMap();
    $("[data-thermal-close]").focus();
  }

  function editThickness(input) {
    const row = api.state.rows.find((item) => item.id === Number(input.dataset.thermalThickness));
    const error = api.setRowThickness(row, input.value);
    input.setCustomValidity(error ? tr(error) : "");
    $("#thermal-input-error").hidden = !error;
    $("#thermal-input-error").textContent = error ? tr(error) : "";
    if (!error) updateResults();
  }

  function invalidateLocation() {
    controller?.abort();
    requestId++;
    settings.busy = false;
  }

  function locationNotice(message) {
    settings.notice = message;
    if ($("#thermal-location-status")) $("#thermal-location-status").textContent = message;
  }

  async function loadLeaflet() {
    if (global.L) return global.L;
    if (!leafletPromise) {
      leafletPromise = new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        css.integrity = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
        css.crossOrigin = "";
        document.head.appendChild(css);
        const script = document.createElement("script");
        script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
        script.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
        script.crossOrigin = "";
        script.onload = () => resolve(global.L);
        script.onerror = () => { css.remove(); script.remove(); leafletPromise = null; reject(new Error(tr("thermalMapUnavailable"))); };
        document.head.appendChild(script);
      });
    }
    return leafletPromise;
  }

  async function initializeMap() {
    if (map) { map.invalidateSize(); return; }
    try {
      const L = await loadLeaflet();
      if (!$("#thermal-map") || map || settings.mode !== "cte") return;
      $("#thermal-map-error").hidden = true;
      settings.mapError = false;
      $("#thermal-retry-map").hidden = true;
      const hasPoint = settings.latitude != null && settings.longitude != null;
      map = L.map("thermal-map").setView(hasPoint ? [settings.latitude, settings.longitude] : [39.5, -4], hasPoint ? 11 : 5);
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      tiles.on("tileerror", () => {
        if (!$("#thermal-map-error")) return;
        $("#thermal-map-error").hidden = false;
        $("#thermal-map-error").textContent = tr("thermalMapUnavailable");
        $("#thermal-retry-map").hidden = false;
        settings.mapError = true;
        api.updateWarningsDisplay();
      });
      map.on("click", (event) => locate(event.latlng.lat, event.latlng.lng));
      if (hasPoint) placeMarker();
      api.updateWarningsDisplay();
    } catch (error) {
      console.error("Thermal map", error);
      settings.mapError = true;
      api.updateWarningsDisplay();
      if ($("#thermal-map-error")) {
        $("#thermal-map-error").hidden = false;
        $("#thermal-map-error").textContent = tr("thermalMapUnavailable");
        $("#thermal-retry-map").hidden = false;
      }
    }
  }

  function placeMarker() {
    if (!map) return;
    const point = [settings.latitude, settings.longitude];
    if (marker) marker.setLatLng(point);
    else marker = global.L.circleMarker(point, { radius: 9, color: "#b71928", fillOpacity: 0.8 }).addTo(map);
    map.panTo(point);
  }

  async function fetchJson(url, signal) {
    if (new URL(url).protocol !== "https:") throw new Error(tr("thermalServiceHttps"));
    const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function reverseGeocode(lat, lng, signal) {
    const key = `${settings.geocoder}|${lat},${lng}`;
    if (cache.has(key)) return cache.get(key);
    const wait = Math.max(0, 1100 - (Date.now() - lastGeocodeAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    lastGeocodeAt = Date.now();
    const url = new URL(settings.geocoder);
    url.search = new URLSearchParams({ lat, lon: lng, format: "jsonv2", zoom: "10", addressdetails: "1", "accept-language": "es" });
    const data = await fetchJson(url.href, signal);
    if (!data.address || !data.address.country_code) throw new Error(tr("thermalProvinceUnavailable"));
    cache.set(key, data.address);
    return data.address;
  }

  async function locate(latitude, longitude) {
    invalidateLocation();
    const id = requestId;
    controller = new AbortController();
    const signal = controller.signal;
    const timeout = setTimeout(() => controller?.signal === signal && controller.abort(), 15000);
    settings.latitude = Number(latitude.toFixed(5));
    settings.longitude = Number(longitude.toFixed(5));
    settings.province = "";
    settings.altitude = null;
    settings.countryCode = null;
    settings.busy = true;
    settings.locationErrors = [];
    locationNotice(tr("thermalLocationLoading"));
    placeMarker();
    updateResults();
    const getElevation = async () => {
      const elevationUrl = new URL(settings.elevationService);
      const lat = settings.latitude;
      const lng = settings.longitude;
      elevationUrl.search = new URLSearchParams({
        SERVICE: "WMS", VERSION: "1.3.0", REQUEST: "GetFeatureInfo",
        LAYERS: "EL.ElevationGridCoverage", QUERY_LAYERS: "EL.ElevationGridCoverage",
        CRS: "CRS:84", BBOX: `${lng - 0.001},${lat - 0.001},${lng + 0.001},${lat + 0.001}`,
        WIDTH: "101", HEIGHT: "101", I: "50", J: "50", INFO_FORMAT: "application/json",
      });
      return fetchJson(elevationUrl.href, signal);
    };
    const responses = await Promise.allSettled([
      reverseGeocode(settings.latitude, settings.longitude, signal),
      getElevation(),
    ]);
    clearTimeout(timeout);
    if (id !== requestId || !$("#thermal-modal-overlay")) return;
    const messages = [];
    const [address, elevation] = responses;
    if (address.status === "fulfilled") {
      settings.countryCode = address.value.country_code === "es" ? "es" : "outside";
      settings.province = engine.provinceFromAddress(address.value) || "";
      if (settings.countryCode === "outside") messages.push("thermalOutsideSpain");
      else if (!settings.province) messages.push("thermalProvinceUnavailable");
    } else {
      console.error("Thermal province lookup", address.reason);
      messages.push("thermalProvinceUnavailable");
    }
    const altitude = elevation.status === "fulfilled" ? engine.number(elevation.value.features?.[0]?.properties?.GRAY_INDEX) : null;
    if (altitude != null && altitude > -500 && altitude < 9000) settings.altitude = altitude;
    else {
      if (elevation.status === "rejected") console.error("Thermal elevation lookup", elevation.reason);
      messages.push("thermalAltitudeUnavailable");
    }
    settings.busy = false;
    settings.locationErrors = messages;
    locationNotice(messages.length ? messages.map(tr).join(" ") : tr("thermalLocationFetched"));
    updateResults();
  }

  global.thermalUI = { configure: (dependencies) => { api = dependencies; }, open, close, refresh,
    refreshSummary: updateResults, results, warnings, iconWarnings, reset, editThickness };
})(window);
