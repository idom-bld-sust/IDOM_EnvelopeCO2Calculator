const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
const state = {
  functionalUnitArea: 1,
  totalFacadeArea: 200,
  materials: [{ material: "Concrete", country: "Spain", unit: "m3", layer: "Opaque", density: 2288, gwpPerDeclaredUnit: 221 }],
  rows: [{ material: "Concrete", country: "Spain", quantity: 0.2, distance: 100, transportMode: "truck" }, { quantity: null }],
  transportFactors: [{ mode: "truck", emissionFactorKgCO2ePerTonKm: 0.13 }],
};
const context = {
  state,
  window: { i18n: { getLang: () => "en" } },
  FACADE_TYPE_ORDER: ["Opaque", "Transparent", "Shading"],
  facadeAreaForType: (layer) => layer === "Shading" ? 50 : 100,
  fmt: (value) => Number.isFinite(value) ? String(value) : "-",
  $: (selector, card) => {
    if (!card.elements.has(selector)) card.elements.set(selector, {});
    return card.elements.get(selector);
  },
  $all: (selector, card) => card.inputs,
};
vm.createContext(context);
new vm.Script(source);
vm.runInContext(fs.readFileSync(path.join(root, "calc.js"), "utf8"), context);
vm.runInContext(source.slice(source.indexOf("  function setFunctionalUnitArea("), source.indexOf("  function renderProjectTotalsCard(")), context);
vm.runInContext(source.slice(source.indexOf("  const CONVERSION_DEFS = ["), source.indexOf("  // ---------- Database tab ----------")), context);

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
}

const baseline = context.grandTotals();
assert.equal(context.setFunctionalUnitArea(10), true);
const scaled = context.grandTotals();
close(state.rows[0].quantity, 2);
assert.equal(state.rows[1].quantity, null);
close(scaled.a1a3, baseline.a1a3 * 10);
close(scaled.a4, baseline.a4 * 10);
close(scaled.project.total, baseline.project.total);
close(scaled.byFacadeType.Opaque.total, baseline.byFacadeType.Opaque.total);
for (const invalid of [0, -1, NaN, Infinity]) {
  assert.equal(context.setFunctionalUnitArea(invalid), false);
  assert.equal(state.functionalUnitArea, 10);
}
assert.equal(context.setFunctionalUnitArea(0.5), true);
close(state.rows[0].quantity, 0.1);

const definitions = vm.runInContext("CONVERSION_DEFS", context);
const editableFields = ["thickness", "", "thickness", "length,height", "metrePerM2", "length,height", "windowHeight,windowWidth", "depth,spacing", ""];
const resultUnits = ["m³/m²", "units/m²", "kg/m²", "units/m²", "kg/m²", "units/m²", "m/m²", "m²/m²", "kg/m²"];
for (const definition of definitions) {
  assert.equal(definition.fields.map((field) => field.key).join(","), editableFields[definition.id - 1]);
  assert.equal(definition.resultUnit, resultUnits[definition.id - 1]);
}
const reinforcedMarkup = source.slice(source.indexOf("  function buildReinforcedConcreteCard("), source.indexOf("  // ---------- Conversion modal"));
assert.deepEqual(Array.from(reinforcedMarkup.matchAll(/data-rc-field="([^"]+)"/g), (match) => match[1]), ["thickness"]);
const expectedPerM2 = [0.15, 1 / 10.5, 1.437, 1 / (0.215 * 0.06), 67.5, 1 / (0.44 * 0.215), 2 * (1.5 + 1.5) / (1.5 * 1.5), 0.25, 2.5];
assert.equal(definitions[6].workbook.unit, "m");
assert.equal(definitions[6].resultUnit, "m/m²");
const conversionCardSource = source.slice(source.indexOf("  function buildConversionCard("), source.indexOf("  function buildReinforcedConcreteCard("));
assert.doesNotMatch(conversionCardSource, /GWP EPD|conv-epd-factor/);
state.rows = definitions.map((definition) => ({ id: definition.id, conversionInputs: {} }));
state.materials = [];
for (const area of [1, 10, 0.5]) {
  state.functionalUnitArea = area;
  for (const definition of definitions) {
    const card = {
      dataset: { rowId: String(definition.id) },
      inputs: definition.fields.map((field) => ({ dataset: { convField: field.key }, value: String(field.default) })),
      elements: new Map(),
    };
    context.updateConversionResult(card, definition);
    close(card._lastResult, expectedPerM2[definition.id - 1] * area);
    assert.equal(context.$('[data-action="apply-conv-result"]', card).disabled, false);
    if (definition.id === 9) {
      assert.equal(context.$('[data-fixed-field="panelAreaPerM2"]', card).textContent, "0.25");
    }
  }
}

state.functionalUnitArea = 10;
const concrete = {
  dataset: { rowId: "999" },
  _declaredUnit: "m2",
  _assumptions: { density: 2400, steelGwpPerKg: 1.6, concreteGwpPerM2: 90 },
  inputs: [],
  elements: new Map(),
};
context.$("[data-rc-field='thickness']", concrete).value = "0.2";
context.updateReinforcedConcreteResult(concrete, "en");
close(concrete._lastResult, 101.52);
const displayedQuantity = context.$("#rc-result", concrete).innerHTML;
assert.equal(displayedQuantity, "Result: <strong>10</strong> m² / 10 m²");
assert.match(context.$("[data-rc-assumptions]", concrete).textContent, /4800 kg \/ 10/);
assert.match(context.$("[data-rc-assumptions]", concrete).textContent, /72 kg \/ 10/);
for (const area of [1, 0.5]) {
  state.functionalUnitArea = area;
  context.updateReinforcedConcreteResult(concrete, "es");
  close(concrete._lastResult, 101.52);
  assert.equal(context.$("#rc-result", concrete).innerHTML, `Resultado: <strong>${area}</strong> m² / ${area} m²`);
}
state.functionalUnitArea = 10;
context.$("[data-rc-field='thickness']", concrete).value = "0.3";
context.updateReinforcedConcreteResult(concrete, "en");
close(concrete._lastResult, 107.28);
assert.equal(context.$("#rc-result", concrete).innerHTML, "Result: <strong>10</strong> m² / 10 m²");
context.$("[data-rc-field='thickness']", concrete).value = "";
context.updateReinforcedConcreteResult(concrete, "en");
assert.equal(context.$('[data-action="apply-rc-result"]', concrete).disabled, true);
assert.match(context.$("#rc-result", concrete).innerHTML, /<strong>-<\/strong>/);
console.log("PASS: functional area scaling, invariant project totals, invalid areas, all nine conversions, single scaling of 8 -> 9, reinforced concrete.");

const slattedMass = { material: "Mass slats", country: "Spain", layer: "Shading", category: "Shading",
  unit: "kg", defaultThickness: 0.015, density: 1490, conversionNumbers: [3], gwpPerDeclaredUnit: 1.03 };
state.materials.push(slattedMass);
state.shading = { type: "slats", depth: 0.3, spacing: 1.2 };
state.functionalUnitArea = 2;
state.rows = [{ ...slattedMass, id: 9999, quantity: 999, conversionInputs: {} }];
const massDefinition = definitions.find((definition) => definition.id === 3);
const massCard = { dataset: { rowId: "9999" },
  inputs: [{ dataset: { convField: "thickness" }, value: "0.015" }], elements: new Map() };
context.updateConversionResult(massCard, massDefinition);
close(massCard._lastResult, 0.015 * 1490 * 0.25 * 2);
close(massCard._lastResult, context.rowDerived(state.rows[0]).quantity);
assert.equal(context.$('[data-fixed-field="density"]', massCard).textContent, "1490");
state.shading.spacing = null;
context.updateConversionResult(massCard, massDefinition);
assert.equal(massCard._lastResult, null);
assert.equal(context.$('[data-action="apply-conv-result"]', massCard).disabled, true);
console.log("PASS: slat helper and main quantity share material density, geometry and functional area, without a generic mass or duplicate scaling.");
state.shading={type:"slats",orientation:"both",
  horizontal:{depth:0.3,spacing:1.2,angle:60},vertical:{depth:0.2,spacing:0.5,angle:-30}};
for (const area of [1,2,10]) {
  state.functionalUnitArea=area;
  for (const id of [3,8,9]) {
    const definition=definitions.find((item)=>item.id===id);
    const card={dataset:{rowId:"9999"},elements:new Map(),
      inputs:id===3 ? [{dataset:{convField:"thickness"},value:"0.015"}] : []};
    context.updateConversionResult(card,definition);
    close(card._lastResult,id===8 ? context.window.calc.slatAreaRatio(state.shading)*area : context.rowDerived(state.rows[0]).quantity);
  }
}
state.shading.vertical.angle=90;
const combinedCard={dataset:{rowId:"9999"},elements:new Map(),inputs:[]};
context.updateConversionResult(combinedCard,definitions.find((item)=>item.id===9));
assert.equal(combinedCard._lastResult,null);
console.log("PASS: helpers 3, 8 and 9 agree with combined inclined slats at different functional areas, use actual material mass, and reject invalid active geometry.");