const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const summary = { innerHTML: "" };
const metrics = { innerHTML: "" };
const layerRows = { innerHTML: "" };
const inputError = { hidden: true, textContent: "" };
const elements = new Map([
  ["#thermal-summary", summary], ["#thermal-metrics", metrics],
  ["#thermal-layer-rows", layerRows], ["#thermal-input-error", inputError],
]);
const context = {
  window: {},
  document: { querySelector: (selector) => elements.get(selector) || null },
};
vm.createContext(context);
for (const file of ["thermal.js", "thermal-ui.js"]) {
  const script = fs.readFileSync(path.join(root, file), "utf8");
  vm.runInContext(file === "thermal-ui.js" ? script.replace("  global.thermalUI = {",
    "  global.testThermalSettings = settings;\n  global.renderComparisonForTest = renderComparison;\n  global.thermalUI = {") : script, context);
}
const api = context.window.thermalUI;
const engine = context.window.thermal;
const state = {
  rows: [
    { id: 1, material: { material: "Insulation", layer: "Opaque", thermalConductivity: 0.04 }, thickness: 0.1 },
    { material: { layer: "Transparent", category: "Glazing", material: "Window", windowUValue: 1.4 } },
  ],
  facadeShares: { Opaque: 80, Transparent: 20, Shading: 0 }, totalFacadeArea: 100,
};
let warningUpdates = 0;
api.configure({
  state, rowDerived: (row) => row, t: (key) => key,
  escapeHtml: (value) => String(value), fmt: (value) => String(value),
  updateWarningsDisplay: () => { warningUpdates++; },
  setRowThickness: (row, value) => {
    if (!(Number(value) > 0)) return "thermalThicknessInvalid";
    row.thickness = Number(value);
    return null;
  },
});
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
const wall = engine.opaque(state.rows).u;
close(api.results().mean, wall * 0.8 + 1.4 * 0.2);
assert.equal(api.results().opening.fraction, 0.2);
assert.equal(api.warnings().length, 0);
api.refresh();
assert.ok(metrics.innerHTML.includes("thermalOpaqueU"));
assert.ok(metrics.innerHTML.includes("thermalWindowU"));
assert.ok(metrics.innerHTML.includes("thermalMeanU"));
assert.ok(!metrics.innerHTML.includes("thermalResistance"), "Total-resistance result metric is removed");
assert.ok(layerRows.innerHTML.includes('class="thermal-glazing-row"'));
assert.ok(layerRows.innerHTML.includes("<td>1.4</td>"), "Glazing U is shown in the main contribution table");
assert.ok(layerRows.innerHTML.includes('data-thermal-thickness="1"'));
assert.ok(layerRows.innerHTML.includes(String(100 * 2.5 / 2.67) + "%"), "Contribution is resistance / total resistance including surfaces");
assert.ok(warningUpdates > 0, "Summary and warnings update even without the modal");
const editableSurface={id:91,material:{material:"Ceramic panel",layer:"Opaque",unit:"m2",editableThickness:true,thermalConductivity:1},thickness:0.018};
state.rows.push(editableSurface);
api.refresh();
assert.ok(layerRows.innerHTML.includes('data-thermal-thickness="91"'),"An explicitly editable m² material has a shared thickness input");
state.rows.pop();
const input = { dataset: { thermalThickness: "1" }, value: "0.2", setCustomValidity(value) { this.error = value; } };
api.editThickness(input);
assert.equal(state.rows[0].thickness, 0.2);
close(api.results().opaque.resistance, 5.17);
assert.ok(layerRows.innerHTML.includes(String(100 * 5 / 5.17) + "%"));
assert.equal(inputError.hidden, true);
input.value = "-1";
api.editThickness(input);
assert.equal(state.rows[0].thickness, 0.2, "Invalid input preserves the shared last valid thickness");
assert.equal(inputError.hidden, false);
assert.equal(input.error, "thermalThicknessInvalid");
state.rows[0].thickness = 0.1;
state.rows[0].material.unit = "m2";
api.refresh();
assert.ok(!layerRows.innerHTML.includes('data-thermal-thickness="1"'), "Opaque m² material dimensions cannot be edited in thermal UI");
delete state.rows[0].material.unit;
const originalWindow = state.rows[1];
state.rows[1] = { material: { layer: "Transparent", category: "Glazing", material: "Double glass", thermalConductivity: 1.1 } };
close(api.results().mean, wall * 0.8 + 1.1 * 0.2);
assert.equal(api.results().uw, null);
api.refresh();
assert.ok(metrics.innerHTML.includes("thermalGlassU"));
assert.ok(!metrics.innerHTML.includes("thermalGlassScope"));
assert.ok(!metrics.innerHTML.includes("thermalGlazing"));
assert.ok(!metrics.innerHTML.includes("thermalSurfaces"));
assert.ok(!metrics.innerHTML.includes("<p>"), "Main thermal metrics contain no explanatory paragraphs");
assert.ok(layerRows.innerHTML.includes("<td>1.1</td>"));
state.rows.push({ material: { ...state.rows[1].material } });
api.refresh();
assert.equal((layerRows.innerHTML.match(/class="thermal-glazing-row"/g) || []).length, 1, "Repeated same glazing is not counted as a second transparent area");
state.rows[2].material = { ...state.rows[1].material, material: "Triple glass", thermalConductivity: 0.7 };
assert.equal(api.results().mean, null);
assert.ok(api.warnings().includes("thermalMultipleGlazing"));
state.rows.pop();
state.rows[1] = originalWindow;
state.facadeShares = { Opaque: 50, Transparent: 50, Shading: 100 };
close(api.results().mean, wall * 0.5 + 1.4 * 0.5);
state.totalFacadeArea = 200;
close(api.results().mean, wall * 0.5 + 1.4 * 0.5);
state.facadeShares.Transparent = 40;
assert.equal(api.results().mean, null);
assert.ok(api.warnings().includes("thermalSharesInvalid"));
for (const value of [NaN, -1, 101, null]) {
  state.facadeShares = { Opaque: 100, Transparent: 0, Shading: value };
  assert.equal(api.results().mean, null);
  assert.ok(api.warnings().includes("thermalSharesInvalid"));
}
state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
state.rows = [state.rows[0]];
close(api.results().mean, wall);
state.totalFacadeArea = 0;
assert.equal(api.results().mean, null);
assert.ok(api.warnings().includes("thermalTotalAreaInvalid"));
state.totalFacadeArea = 100;
state.facadeShares = { Opaque: 0, Transparent: 100, Shading: 0 };
assert.ok(api.warnings().includes("thermalUwMissing"));
state.rows = [{ material: { layer: "Transparent", category: "Glazing", material: "Window", windowUValue: 1.4 } }];
close(api.results().mean, 1.4);
assert.equal(api.warnings().length, 0, "All-transparent facade does not require an opaque wall");
api.reset();
assert.equal(api.results().comparison, null);
assert.equal(api.results().zone, null);
assert.equal(api.results().opening.fraction, 1, "Reset must not create an independent opening percentage");
state.rows = [{ material: { layer: "Transparent", category: "Glazing", material: "Glass only", thermalConductivity: 0.7 } }];
close(api.results().mean, 0.7);
state.rows = [];
state.facadeShares = { Opaque: 0, Transparent: 0, Shading: 0 };
assert.equal(api.results().mean, null);
assert.ok(api.warnings().includes("thermalNoFacadeParts"));
assert.equal(api.iconWarnings().length, 0, "No façade parts is not selected for the thermal icon");
const settings = context.window.testThermalSettings;
Object.assign(settings, { mode: "cte", mapError: true,
  locationErrors: ["thermalProvinceUnavailable", "thermalAltitudeUnavailable", "thermalOutsideSpain"] });
const incompleteResult = {
  areaValid: false, opening: { error: "thermalSharesInvalid", fraction: 0.5 },
  glazing: { count: 1, basis: "glass" }, transparentU: 1.1,
  opaque: { incomplete: true, u: null }, zone: null, comparison: { status: "exceeded" },
};
assert.deepEqual(Array.from(api.iconWarnings(incompleteResult)), ["thermalLocationRequired"],
  "Icon excludes area/share errors, missing complete-window Uw, map failures and CTE results");
assert.ok(api.warnings(incompleteResult).includes("thermalCte-exceeded"), "CTE diagnostics remain available");
assert.ok(!api.warnings(incompleteResult).includes("thermalOmittedWarning"),"The removed generic omitted-layers text is not displayed");
assert.deepEqual(Array.from(api.iconWarnings({ ...incompleteResult, transparentU: null })),
  ["thermalUwMissing", "thermalLocationRequired"]);
assert.deepEqual(Array.from(api.iconWarnings({ ...incompleteResult, glazing: { count: 2 } })),
  ["thermalMultipleGlazing", "thermalLocationRequired"]);
api.reset();
const source = fs.readFileSync(path.join(root, "thermal-ui.js"), "utf8");
const comparisonHtml = context.window.renderComparisonForTest(engine.cte(0.25, 1.4, 0.2, "D3", false), 0.48);
assert.ok(comparisonHtml.includes("0.48 W/m²K"));
assert.ok(comparisonHtml.includes("0.41 W/m²K"));
assert.ok(comparisonHtml.includes("1.8 W/m²K"));
assert.ok(comparisonHtml.includes("thermal-value--calculated"));
assert.ok(comparisonHtml.includes("thermal-value--limit"));
assert.ok(comparisonHtml.includes("thermal-yellow"));
assert.ok(comparisonHtml.includes('class="thermal-opaque-scope">thermalOpaqueOnly'));
assert.ok(comparisonHtml.includes('class="thermal-cte-scope hint-text">thermalCteScope'));
assert.equal((comparisonHtml.match(/thermalComponentWithin/g) || []).length, 2);
assert.ok(!comparisonHtml.includes("thermal-meter-threshold"));
assert.ok(!comparisonHtml.includes("thermalOfLimit"));
assert.doesNotMatch(comparisonHtml, />[^<]*%[^<]*</, "No percentage is shown in the comparison");
assert.ok(!comparisonHtml.includes("thermalWeightedReference"));
assert.ok(!comparisonHtml.includes("thermalCte-within"));
const missingWindowHtml = context.window.renderComparisonForTest(engine.cte(0.25, null, 0.2, "D3", false), 0.48);
assert.ok(!missingWindowHtml.includes("thermalComparison-incomplete"));
assert.ok(!missingWindowHtml.includes("thermalWindowU"), "Missing complete-window U must not fabricate an opening comparison");
const glassResult = { opening:{fraction:0.2}, glazing:{basis:"glass"}, transparentU:1.1, opaque:{incomplete:false} };
const glassHtml = context.window.renderComparisonForTest(engine.cte(0.25, null, 0.2, "D3", false), 0.42, glassResult);
assert.ok(glassHtml.includes("thermalGlassU"));
assert.ok(!glassHtml.includes("thermalCteGlassScope"));
assert.ok(!glassHtml.includes("thermalGlassBelowLimit"));
assert.equal((glassHtml.match(/thermalComponentWithin/g) || []).length, 1, "Ug must not establish opening compliance");
const aboveGlassHtml = context.window.renderComparisonForTest(engine.cte(0.25, null, 0.2, "D3", false), 0.64,
  {...glassResult, transparentU:2.2});
assert.ok(aboveGlassHtml.includes("thermal-red"));
const noGlassHtml = context.window.renderComparisonForTest(engine.cte(0.25, null, 0.2, "D3", false), null,
  {...glassResult, transparentU:null});
assert.ok(noGlassHtml.includes("thermalOpeningNotAssessable"));
assert.ok(!noGlassHtml.includes("thermalGlassBelowLimit"));
const opaquePartialHtml = context.window.renderComparisonForTest(engine.cte(0.25, 1.4, 0.2, "D3", true), 0.48,
  {...glassResult, opaque:{incomplete:true}});
assert.ok(opaquePartialHtml.includes("thermalOpaquePartial"));
assert.equal((opaquePartialHtml.match(/thermalComponentWithin/g) || []).length, 1, "Partial opaque U must not establish wall compliance");
const allGlassHtml = context.window.renderComparisonForTest(engine.cte(null, 1.4, 1, "D3", false), 1.4,
  {...glassResult, opening:{fraction:1}});
assert.ok(!allGlassHtml.includes("thermalOpaqueOnly"), "All-transparent façades must not display an opaque-only result");
assert.ok(allGlassHtml.includes("thermalComponentWithin"));
const exceededHtml = context.window.renderComparisonForTest(engine.cte(0.5, null, 0, "D3", false), 0.5);
assert.ok(exceededHtml.includes("thermalComparison-exceeded"));
assert.ok(exceededHtml.includes("thermal-red"));
assert.match(source, /Uglobal = Σ\(Ui × Ai\) \/ ΣAi/);
assert.doesNotMatch(source, /id="thermal-shared-areas"|id="thermal-geocoder"|id="thermal-elevation-service"/);
assert.doesNotMatch(source, /id="thermal-openings"|id="thermal-total-area"|openingsValue|openingsMode/);
assert.doesNotMatch(source, /id="thermal-mode"|value="basic"/);
assert.match(source, /id="thermal-title">\$\{tr\("cteCompliance"\)\}/);
assert.equal((source.match(/id="thermal-layer-rows"/g) || []).length, 1);
console.log("PASS: main-card editable layers and exact R contributions, shared thickness and area/percentage source, CTE-only modal, shading independence, weighted U, invalid inputs and reset.");
