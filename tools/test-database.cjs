const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
const database = JSON.parse(fs.readFileSync(path.join(root, "data", "materials.json"), "utf8"));
const storage = new Map();
let confirmReset = true;
let thermalResets = 0;
let thermalIconWarnings = [];
const context = {
  window: { i18n: { t: (key) => key, getLang: () => "en" },
    thermalUI: { reset: () => { thermalResets++; }, warnings: () => [], iconWarnings: () => thermalIconWarnings } },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
  setTimeout: () => {},
  document: { querySelector: () => null, baseURI: "http://localhost:8765/" },
  URL, TypeError,
  FormData: class { constructor(values) { this.get = (key) => values[key] ?? null; } },
  alert: (message) => { throw new Error(message); },
  confirm: () => confirmReset,
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, "calc.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(root, "thermal.js"), "utf8"), context);
assert.ok(source.includes("\n  init();"));
vm.runInContext(source.replace("\n  init();", `
  render = () => {};
  updateTotalsDisplay = () => {};
  window.testApi = {
    state, fmt, newRow, handleRowFieldChange, rowDerived, grandTotals, combinedProjectGwp, biogenicProjectGwp, biogenicModalContent, rowGwpContributions, topGwpContributors, fireResultDetails, onSubmit, priceForRow, priceTotals, priceModalContent,
    MATERIAL_COLUMNS, saveConversionSettings, restoreConversionSettings, loadLocalMaterials, storeLocalMaterial, saveCalculatorDraft,
    carbonScore, needsCarbonAlert, carbonAlternatives, carbonComparison, carbonComparisonChart, carbonAlertContent,
    closeCarbonAlert, renderCarbonAlert, useCarbonAlternative,
    setRowThickness, setRowConversionInput, conversionValueForRow, updateShadingThicknessResult,
    facadeTypesForRows, facadeSharesForRows, syncFacadeShares, setFacadeShare, onInput,
    solutionRequirementWarnings, requireSolutionSupports, renderFireModal, epdReference, epdModalContent,
    filteredDatabaseRows, databaseFilterOptions, calculatorMaterialOptions, onChange, onClick, quantityForRow, setFunctionalUnitArea, CONVERSION_DEFS, resetSolution, calculatorWarnings,
    methodologySections, renderGuideSteps, USER_GUIDE, CONTRIBUTOR_GUIDE, ASSUMPTIONS_EN, ASSUMPTIONS_ES,
  };`), context);
const api = context.window.testApi;
for (const lang of ["en","es"]) {
  const sections = api.methodologySections(lang);
  const methodology = lang === "es" ? api.ASSUMPTIONS_ES : api.ASSUMPTIONS_EN;
  assert.equal(sections.map((section) => section.html).join(""), methodology.replace(/<h3>.*?<\/h3>/g,""),
    "Moving methodology into topic modals must preserve all its content");
  assert.equal(new Set(sections.map((section) => section.id)).size, sections.length);
  const guideTopics = [];
  for (const [guide,prefix] of [[api.USER_GUIDE[lang],""],[api.CONTRIBUTOR_GUIDE[lang],"contributor-"]]) {
    const markup = api.renderGuideSteps(guide,prefix);
    if (!prefix) {
      assert.ok(markup.includes('class="guide-reference-workflow"'),"Reference workflow must be visible inside a user step, not only in a modal");
      for (const instruction of guide.steps[0].checklist) assert.ok(markup.includes(instruction));
    }
    for (const step of guide.steps) {
      const topic = `${prefix}${step.id}`;
      assert.ok(markup.includes(`data-guide-topic="${topic}"`),"Every card must open its own namespaced topic");
      guideTopics.push(topic);
    }
  }
  assert.equal(new Set([...guideTopics,...sections.map((section) => section.id)]).size,guideTopics.length+sections.length,
    "User, contributor and reference modals must not collide");
}
assert.deepEqual(Array.from(api.methodologySections("en"),(section)=>section.id),
  Array.from(api.methodologySections("es"),(section)=>section.id),"Technical navigation must remain stable when changing language");
assert.equal(api.fmt(1),"1.00");
assert.equal(api.fmt(0.018),"0.02");
assert.equal(api.fmt(2.925,5),"2.93");
assert.equal(api.fmt(null),"-");
assert.equal(api.state.totalFacadeArea, 1);
api.state.materials = database.materials;
{
  const [typical, lower, bio, pending] = ["Aluminium sandwich panel", "Aluminium composite recycled", "Clay", "Calcium silicate panel"]
    .map((name) => database.materials.find((material) => material.material === name));
  api.state.materialClasses = { [typical.material]: "conventional", [lower.material]: "lowerCarbon", [bio.material]: "bioBased" };
  api.state.calculatorMaterialClass = "bioBased";
  assert.deepEqual(Array.from(api.calculatorMaterialOptions([typical, lower, bio, pending], typical)), [typical, bio]);
  api.state.databaseFilters.materialClass = "lowerCarbon";
  assert.deepEqual(Array.from(api.filteredDatabaseRows(), ({ material }) => material),
    database.materials.filter((material) => material.material === lower.material));
  api.state.calculatorMaterialClass = "";
  delete api.state.databaseFilters.materialClass;
  api.state.materialClasses = {};
}
assert.equal(api.MATERIAL_COLUMNS.length, 30);
assert.equal(new Set(api.MATERIAL_COLUMNS.map(([key]) => key)).size, 30);
assert.equal(api.MATERIAL_COLUMNS[0][0], "materialId");
assert.equal(database.materials.length, 119);
const sandwichVariants = database.materials.filter((material) =>
  material.category === "Main layer" && material.material === "Aluminium sandwich panel");
assert.deepEqual(sandwichVariants.map((material) => material.materialType).sort(), ["Composite", "Metal"]);
for (const material of sandwichVariants) {
  assert.deepEqual(material.conversionNumbers, [1]);
  assert.ok(Math.abs(material.defaultThickness * material.gwpPerDeclaredUnit - 59.8) < 1e-9);
}
const originalMaterials = [...api.state.materials];
const precast = database.materials.find((material) => material.material === "Precast Concrete panel");
assert.equal(precast.category,"Main layer");
assert.equal(api.rowDerived({...precast,category:"Exterior finish",quantity:1}).material,precast,
  "Existing saved solutions must resolve the same precast product after its category correction");
for (const [id, oldName] of [["O_IF_01", "Clay"], ["O_IF_03", "Gypsum mortar/render"],
  ["O_IF_05", "Plasterboard"], ["O_IF_06", "Lime"]]) {
  const renamed = database.materials.find((material) => material.materialId === id);
  assert.equal(api.rowDerived({ ...renamed, material: oldName, quantity: null }).material, renamed,
    "Saved interior finishes retain their exact product after source renaming");
}
const filters = api.state.databaseFilters;
filters.search = "F\u00c1VEKER";
assert.ok(api.filteredDatabaseRows().length > 0);
assert.ok(api.filteredDatabaseRows().every(({ material }) => material.manufacturer === "FAVEKER"));
filters.search = "aluminium spain";
assert.ok(api.filteredDatabaseRows().every(({ material }) =>
  material.material.toLowerCase().includes("aluminium") || String(material.oneClickMaterial).toLowerCase().includes("aluminium")));
assert.ok(api.filteredDatabaseRows().every(({ material }) => String(material.country).toLowerCase() === "spain"));
filters.search = "";
filters.layer = "opaque";
filters.category = "exterior finish";
filters.materialType = "metal";
filters.country = "spain";
const filtered = api.filteredDatabaseRows();
assert.ok(filtered.length > 0);
for (const { material, index } of filtered) {
  assert.equal(material.layer, "Opaque");
  assert.equal(material.category, "Exterior finish");
  assert.equal(material.materialType, "Metal");
  assert.equal(material.country.toLowerCase(), "spain");
  assert.equal(api.state.materials[index], material, "Actions must keep original database indices");
}
assert.equal(api.databaseFilterOptions("country").filter(([value]) => value === "spain").length, 1);
filters.search = "not-a-material-123456";
assert.equal(api.filteredDatabaseRows().length, 0);
Object.assign(filters, { search: "", layer: "", category: "", materialType: "", country: "" });
const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
for (const direction of ["asc", "desc"]) {
  filters.sort = direction;
  const rows = api.filteredDatabaseRows();
  for (let index = 1; index < rows.length; index++) {
    const comparison = collator.compare(rows[index - 1].material.material, rows[index].material.material);
    assert.ok(direction === "asc" ? comparison <= 0 : comparison >= 0);
  }
}
assert.ok(api.state.materials.every((material, index) => material === originalMaterials[index]), "Sorting must not reorder stored materials");
Object.assign(filters, { category: "exterior finish", materialType: "metal" });
api.onChange({ target: { dataset: { dbFilter: "layer" }, value: "transparent" } });
assert.equal(filters.category, "");
assert.equal(filters.materialType, "");
assert.ok(api.databaseFilterOptions("category").every(([value]) =>
  api.state.materials.some((material) => material.layer === "Transparent" && material.category.toLowerCase() === value)));
Object.assign(filters, { layer: "", category: "", materialType: "", country: "", search: "", sort: "source" });
assert.deepEqual(api.filteredDatabaseRows().map(({ index }) => index), api.filteredDatabaseRows().map((_, index) => index));
console.log("PASS: combined database filters, accent-insensitive search, country normalization, A-Z/Z-A order, cascading options and stable original action indices.");
const existingRows = [api.newRow(), api.newRow()];
existingRows[0].material = "Existing inner layer";
existingRows[0].quantity = 5;
existingRows[1].thickness = 0.1;
api.state.rows = [...existingRows];
const existingSnapshot = JSON.stringify(existingRows);
const addAction = { dataset: { action: "add-row" } };
const addEvent = { target: { closest: (selector) => selector === "[data-action]" ? addAction : null } };
api.onClick(addEvent);
const firstAdded = api.state.rows[2];
assert.equal(firstAdded.material, "");
assert.equal(firstAdded.quantity, null);
assert.equal(api.state.rows[0], existingRows[0]);
assert.equal(api.state.rows[1], existingRows[1]);
api.onClick(addEvent);
assert.equal(api.state.rows.length, 4);
assert.equal(api.state.rows[2], firstAdded, "Successive additions must appear at the bottom");
assert.equal(JSON.stringify(api.state.rows.slice(0, 2)), existingSnapshot, "Existing layer data and order must not change");
assert.equal(new Set(api.state.rows.map((row) => row.id)).size, 4);
api.state.rows = [];
api.onClick(addEvent);
assert.equal(api.state.rows.length, 1, "Adding to an empty calculator must still work");
api.state.functionalUnitArea = 3;
api.state.totalFacadeArea = 100;
api.state.facadeShares = { Opaque: 70, Transparent: 30, Shading: 10 };
api.state.calculatorNotice = "catalogueLoadedIncomplete";
api.state.functionalUnitError = "functionalUnitInvalid";
api.state.convModalRowId = 1;
api.state.fireModalOpen = true;
api.state.epdModalOpen = true;
api.state.epdRowId = 1;
api.state.warningsModalOpen = true;
api.state.catalogueModalOpen = true;
const resetSnapshot = JSON.stringify(api.state);
assert.ok(!api.calculatorWarnings().includes("catalogueLoadedIncomplete"));
assert.ok(!api.calculatorWarnings().includes("functionalUnitInvalid"));
assert.doesNotMatch(source, /data-row-share/);
confirmReset = false;
assert.equal(api.resetSolution(), false);
assert.equal(JSON.stringify(api.state), resetSnapshot);
assert.equal(thermalResets, 0);
confirmReset = true;
const catalogueReference = api.state.catalogue;
const materialReference = api.state.materials;
assert.equal(api.resetSolution(), true);
assert.equal(thermalResets, 1);
assert.equal(api.state.rows.length, 1);
assert.equal(api.state.rows[0].material, "");
assert.equal(api.state.functionalUnitArea, 1);
assert.equal(api.state.totalFacadeArea, 1);
assert.equal(api.state.facadeShares.Opaque, 100);
assert.equal(api.state.facadeShares.Transparent, 0);
assert.equal(api.state.calculatorNotice, "");
assert.equal(api.state.functionalUnitError, "");
assert.equal(api.state.convModalRowId, null);
assert.equal(api.state.fireModalOpen, false);
assert.equal(api.state.epdModalOpen, false);
assert.equal(api.state.epdRowId, null);
assert.equal(api.state.warningsModalOpen, false);
assert.equal(api.state.warningSection, "general");
assert.equal(api.state.catalogueModalOpen, false);
assert.equal(api.state.catalogue, catalogueReference);
assert.equal(api.state.materials, materialReference);
assert.equal(api.calculatorWarnings().includes("catalogueLoadedIncomplete"), false);
console.log("PASS: rows append preserving order, confirmed reset clears solution and thermal location only, cancellation is atomic.");

function select(row, field, value) {
  api.handleRowFieldChange({ dataset: { row: String(row.id), field }, value });
}
function selectMaterial(row, material) {
  select(row, "layer", material.layer);
  select(row, "category", material.category);
  select(row, "materialType", material.materialType);
  select(row, "material", String(api.state.materials.indexOf(material)));
}

let automaticCount = 0;
const closeQuantity = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
for (const material of database.materials) {
  const selected = api.newRow();
  api.state.rows = [selected];
  selectMaterial(selected, material);
  const snapshot = JSON.stringify(selected);
  const definitions = api.CONVERSION_DEFS.filter((def) =>
    material.conversionNumbers.includes(def.id) && def.workbook.unit === material.unit);
  const expectedPerM2 = material.unit === "m2" ? 1 : definitions.length === 1 ? api.conversionValueForRow(definitions[0].id, selected) : null;
  const solidFraction = material.layer === "Shading" && material.category === "Shading" ? 0.8 : 1;
  for (const area of [1, 3, 0.5]) {
    api.state.functionalUnitArea = area;
    const derived = api.rowDerived(selected);
    assert.equal(derived.automatic, true);
    if (expectedPerM2 == null) {
      assert.equal(derived.quantity, null);
      assert.equal(derived.error, "quantityDefaultUnavailable");
      assert.equal(derived.gwpA1A3, null);
    } else {
      closeQuantity(derived.quantity, expectedPerM2 * area);
      if (material.gwpPerDeclaredUnit == null) assert.equal(derived.gwpA1A3, null);
      else closeQuantity(derived.gwpA1A3, material.gwpPerDeclaredUnit * expectedPerM2 * area * solidFraction);
      assert.equal(derived.error, null);
    }
  }
  if (expectedPerM2 != null) automaticCount++;
  assert.equal(JSON.stringify(selected), snapshot, "Automatic calculation must not mutate saved/manual quantities");
}
assert.equal(automaticCount, database.materials.length, "Every material must have an automatic quantity");
api.state.functionalUnitArea = 1;
const autoMaterial = database.materials.find((material) => material.unit === "m3" && material.conversionNumbers.includes(1));
const autoRow = { ...autoMaterial, id: 9000, quantity: null, conversionInputs: { 1: { thickness: 0.3 } } };
api.state.rows = [autoRow];
closeQuantity(api.rowDerived(autoRow).quantity, 0.3);
const autoProject = api.grandTotals().project.total;
assert.equal(api.setFunctionalUnitArea(4), true);
closeQuantity(api.rowDerived(autoRow).quantity, 1.2);
closeQuantity(api.grandTotals().project.total, autoProject);
assert.equal(autoRow.quantity, null);
autoRow.quantity = 2;
closeQuantity(api.rowDerived(autoRow).quantity, 2);
autoRow.quantity = 0;
assert.equal(api.rowDerived(autoRow).gwpA1A3, 0);
assert.equal(api.rowDerived(autoRow).automatic, false);
for (const invalid of [-1, NaN, Infinity, "2"]) {
  autoRow.quantity = invalid;
  assert.equal(api.rowDerived(autoRow).error, "quantityInvalid");
  assert.equal(api.rowDerived(autoRow).gwpA1A3, null);
}
autoRow.quantity = null;
autoRow.conversionInputs[1].thickness = "";
assert.equal(api.rowDerived(autoRow).error, "quantityDefaultUnavailable");
autoRow.conversionInputs[1].thickness = 0.2;
closeQuantity(api.rowDerived(autoRow).quantity, 0.8);
const ambiguousMaterial = { ...autoMaterial, unit: "unit", conversionNumbers: [4, 6] };
assert.equal(api.quantityForRow({ quantity: null }, ambiguousMaterial, 1).error, "quantityDefaultUnavailable");
const zeroShading = { ...autoMaterial, unit: "m2", conversionNumbers: [8] };
assert.equal(api.quantityForRow({ quantity: null, conversionInputs: { 8: { depth: 0 } } }, zeroShading, 1).quantity, 1);
api.state.functionalUnitArea = 1;
console.log("PASS: exact defaults for all materials, saved helper inputs, area scaling, manual/zero precedence, explicit invalid/incompatible/ambiguous warnings and no mutation.");

for (const material of database.materials) {
  const row = api.newRow();
  api.state.rows = [row];
  selectMaterial(row, material);
  assert.equal(api.rowDerived(row).material, material);
  assert.equal(row.country, material.country || "");
  row.quantity = 2;
  row.holesPercent = 0;
  row.distance = 100;
  row.transportMode = "legacy";
  const derived = api.rowDerived(row);
  assert.equal(derived.gwpA1A3, material.gwpPerDeclaredUnit == null ? null : material.gwpPerDeclaredUnit * (material.unit === "m2" ? api.state.functionalUnitArea : 2));
  assert.equal(derived.gwpA4, null);
  assert.equal(derived.total, derived.gwpA1A3 || 0);
  select(row, "category", "");
  assert.equal(row.materialType, "");
  assert.equal(row.material, "");
  assert.equal(row.country, "");
  assert.equal(row.quantity, null);
  assert.equal(api.rowDerived(row).material, null);
}

const shadingBamboo = database.materials.find((material) => material.material === "Bamboo");
const bamboo = [shadingBamboo, { ...shadingBamboo, materialId: "TEST_BAMBOO_MAIN", layer: "Opaque", category: "Main layer" }];
api.state.materials = [...database.materials, bamboo[1]];
const row = api.newRow();
api.state.rows = [row];
selectMaterial(row, bamboo[0]);
row.conversionInputs = { 1: { thickness: 0.3 } };
api.saveConversionSettings(row);
selectMaterial(row, bamboo[1]);
assert.equal(Object.keys(row.conversionInputs).length, 0);
selectMaterial(row, bamboo[0]);
assert.equal(row.conversionInputs[1].thickness, 0.3);
api.state.materials = database.materials;

api.state.functionalUnitArea = 2;
api.state.totalFacadeArea = 100;
api.state.rows = ["Opaque", "Transparent", "Shading"].map((layer) => {
  const material = database.materials.find((item) => item.layer === layer && item.gwpPerDeclaredUnit != null);
  const selected = api.newRow();
  api.state.rows.push(selected);
  selectMaterial(selected, material);
  selected.quantity = 2;
  selected.holesPercent = 0;
  return selected;
});
api.state.facadeShares = { Opaque: 60, Transparent: 40, Shading: 10 };
const totals = api.grandTotals();
const expected = api.state.rows.reduce((sum, selected) => sum +
  api.rowDerived(selected).gwpPerDeclaredUnit * api.state.facadeShares[selected.layer], 0);
assert.ok(Math.abs(totals.project.total - expected) < 1e-8);
assert.equal(totals.project.a4, 0);

// Editing must retain Excel placeholders, every imported field and extra metadata.
const materialFormValues = (material) => Object.fromEntries(api.MATERIAL_COLUMNS.map(([key]) =>
  [key, key === "editableThickness" ? (material[key] ? "on" : "off") : String(material[key] ?? "")]));
api.state.materials[0] = { ...api.state.materials[0], epdPdf: "assets/epds/fixture.pdf" };
for (const [index, material] of database.materials.entries()) {
  api.state.editingMaterialIndex = index;
  const form = materialFormValues(material);
  form.conversionNumbers = material.conversionNumbers.join(",");
  form.assumptionNote = "";
  if (!form.oneClickMaterial || !form.defaultThickness) {
    assert.throws(() => api.onSubmit({ target: { ...form, id: "material-form" }, preventDefault() {} }), /dbRequiredField/);
    assert.deepEqual(api.state.materials[index], material);
    continue;
  }
  api.onSubmit({ target: { ...form, id: "material-form" }, preventDefault() {} });
  const edited = api.state.materials[index];
  for (const [key] of api.MATERIAL_COLUMNS) {
    assert.equal(edited[key], material[key], `${material.material}: ${key}`);
  }
  assert.equal(edited.usesMassPerUnitHint, material.usesMassPerUnitHint);
  assert.equal(edited.epdPdf, material.epdPdf);
}
assert.equal(api.state.materials.length, database.materials.length);
assert.equal(api.state.materials[0].epdPdf, "assets/epds/fixture.pdf");
const gap = api.state.materials.find((material) => material.thermalRole === "ventilated-air-gap");
assert.equal(gap.layer, "Opaque");
assert.equal(gap.gwpPerDeclaredUnit, 0);
assert.equal(gap.thermalConductivity, null);
const glazingIndex = api.state.materials.findIndex((material) => material.category === "Glazing" && material.layer === "Transparent");
const glazing = api.state.materials[glazingIndex];
const glazingForm = materialFormValues(glazing);
glazingForm.conversionNumbers = glazing.conversionNumbers.join(",");
glazingForm.windowUValue = "1.4";
glazingForm.rank = "Low";
api.state.editingMaterialIndex = glazingIndex;
api.onSubmit({ target: { ...glazingForm, id: "material-form" }, preventDefault() {} });
assert.equal(api.state.materials[glazingIndex].windowUValue, 1.4);
for (const key of ["layer", "category", "materialType", "material", "oneClickMaterial", "editableThickness", "defaultThickness", "unit"]) {
  assert.throws(() => api.onSubmit({
    target: { ...glazingForm, [key]: " ", id: "material-form" }, preventDefault() {},
  }), /dbRequiredField/);
}
assert.equal(api.state.materials[glazingIndex].windowUValue, 1.4);
assert.equal(api.state.materials[glazingIndex].rank, "Low", "Carbon score is editable text, not a numeric Rank");
api.state.editingMaterialIndex = glazingIndex;
assert.throws(() => api.onSubmit({
  target: { ...glazingForm, windowUValue: "-1", id: "material-form" }, preventDefault() {},
}));
assert.equal(api.state.materials[glazingIndex].windowUValue, 1.4);
const volume = api.state.materials.find((material) => material.unit === "m3" && material.conversionNumbers.includes(1));
const mass = api.state.materials.find((material) => material.unit === "kg" && material.conversionNumbers.includes(3));
function thicknessRow(material) {
  const selected = api.newRow();
  api.state.rows = [selected];
  selectMaterial(selected, material);
  return selected;
}
api.state.functionalUnitArea = 2;
const volumeRow = thicknessRow(volume);
const freshVolumeRow = { ...volume, quantity: null, thickness: null, conversionInputs: {} };
assert.equal(api.rowDerived(freshVolumeRow).thickness, volume.defaultThickness);
closeQuantity(api.rowDerived(freshVolumeRow).quantity, volume.defaultThickness * 2);
assert.equal(api.setRowThickness(volumeRow, "0,4"), null);
assert.equal(volumeRow.thickness, 0.4);
assert.equal(volumeRow.quantity, 0.8);
assert.equal(api.rowDerived(volumeRow).thickness, 0.4);
assert.equal(api.rowDerived(volumeRow).gwpA1A3, volume.gwpPerDeclaredUnit * 0.8);
assert.equal(volumeRow.quantity, api.conversionValueForRow(1, volumeRow) * 2);
for (const invalid of ["", "X", 0, -1, Infinity]) {
  assert.equal(api.setRowThickness(volumeRow, invalid), "thermalThicknessInvalid");
  assert.equal(volumeRow.thickness, 0.4);
  assert.equal(volumeRow.quantity, 0.8);
}
select(volumeRow, "material", "");
selectMaterial(volumeRow, volume);
assert.equal(volumeRow.thickness, 0.4);
const massRow = thicknessRow(mass);
massRow.conversionInputs = { 3: { density: 1000, thickness: 0.1 } };
assert.equal(api.setRowThickness(massRow, 0.2), null);
assert.equal(massRow.quantity, 400);
assert.equal(massRow.conversionInputs[3].density, 1000);
assert.equal(massRow.quantity, api.conversionValueForRow(3, massRow) * 2);
assert.equal(api.rowDerived(massRow).gwpA1A3, mass.gwpPerDeclaredUnit * 400);
assert.equal(api.setRowConversionInput(massRow, 3, "thickness", 0.3), null);
assert.equal(massRow.thickness, 0.3);
assert.equal(massRow.quantity, 600);
assert.equal(api.rowDerived(massRow).thickness, 0.3);
assert.equal(api.conversionValueForRow(3, massRow), 300);
assert.equal(api.setRowThickness(massRow, 0.25), null);
assert.equal(massRow.conversionInputs[3].thickness, 0.25);
assert.equal(massRow.quantity, 500);
const validHelperSnapshot = JSON.stringify(massRow);
for (const invalid of [0, -1, NaN, Infinity]) {
  assert.equal(api.setRowConversionInput(massRow, 3, "thickness", invalid), "conversionInputInvalid");
  assert.equal(JSON.stringify(massRow), validHelperSnapshot);
}
selectMaterial(massRow, mass);
assert.equal(massRow.thickness, 0.25, "Shared helper/thermal thickness survives material re-selection");
assert.equal(massRow.conversionInputs[3].thickness, 0.25);
const brick = { ...volume, material: "Test shared brick dimensions", unit: "unit", conversionNumbers: [4] };
api.state.materials.push(brick);
const brickRow = thicknessRow(brick);
brickRow.quantity = 10;
assert.equal(api.setRowConversionInput(brickRow, 4, "length", 0.25), null);
closeQuantity(brickRow.quantity, 2 / (0.25 * 0.06));
assert.equal(api.setRowConversionInput(brickRow, 4, "height", 0.1), null);
closeQuantity(brickRow.quantity, 80);
const shading = { ...volume, material: "Test shared shading", layer: "Shading", unit: "kg", conversionNumbers: [8, 9] };
api.state.materials.push(shading);
const shadingRow = thicknessRow(shading);
assert.equal(api.setRowConversionInput(shadingRow, 8, "depth", 0.6), null);
closeQuantity(shadingRow.quantity, api.conversionValueForRow(9, shadingRow) * 2);
const incompatible = { ...volume, material: "Test incompatible frame", layer: "Transparent", unit: "m2", conversionNumbers: [7] };
api.state.materials.push(incompatible);
const frameRow = thicknessRow(incompatible);
frameRow.quantity = 5;
assert.equal(api.setRowConversionInput(frameRow, 7, "windowWidth", 2), "quantityM2Fixed");
assert.equal(frameRow.quantity, 5, "Incompatible helpers must not change declared-unit quantities");
assert.equal(frameRow.conversionInputs[7], undefined);
assert.equal(api.rowDerived(frameRow).quantity, api.state.functionalUnitArea);
const linearSteel = { ...volume, material: "Test linear steel thickness", unit: "kg", conversionNumbers: [5] };
api.state.materials.push(linearSteel);
const linearRow = thicknessRow(linearSteel);
const linearQuantity = api.rowDerived(linearRow).quantity;
assert.equal(api.setRowThickness(linearRow, 0.05), null);
closeQuantity(api.rowDerived(linearRow).quantity, linearQuantity, "Thickness alone must not replace linear steel mass with a slab mass");
closeQuantity(api.rowDerived(linearRow).quantity, api.conversionValueForRow(5, linearRow) * 2);
api.state.rows = [massRow];
const beforeInvalid = JSON.stringify(massRow);
api.state.functionalUnitArea = 0;
assert.equal(api.setRowThickness(massRow, 0.3), "thermalThicknessAreaInvalid");
assert.equal(JSON.stringify(massRow), beforeInvalid);
api.state.functionalUnitArea = 2;
const surface = api.state.materials.find((material) => material.unit === "m2" && !/reinforced/i.test(material.material));
const surfaceRow = thicknessRow(surface);
surfaceRow.quantity = 2;
assert.equal(api.setRowThickness(surfaceRow, 0.12), "quantityM2Fixed");
assert.equal(api.rowDerived(surfaceRow).thickness, surface.defaultThickness);
assert.equal(surfaceRow.quantity, 2);
assert.equal(api.rowDerived(surfaceRow).gwpPerDeclaredUnit, surface.gwpPerDeclaredUnit);
for (const quantity of [0, 99, NaN, Infinity]) {
  surfaceRow.quantity = quantity;
  closeQuantity(api.rowDerived(surfaceRow).quantity, 2);
}
surfaceRow.thickness = 9;
surfaceRow.conversionInputs = { 7: { windowHeight: 20 }, 8: { depth: 5 } };
assert.equal(api.rowDerived(surfaceRow).thickness, surface.defaultThickness);
assert.equal(api.setFunctionalUnitArea(3), true, "Ignored stale m² quantities must not block area changes");
closeQuantity(api.rowDerived(surfaceRow).quantity, 3);
assert.equal(api.setRowConversionInput(surfaceRow, 8, "depth", 2), "quantityM2Fixed");
api.state.functionalUnitArea = 2;
const reinforced = { layer: "Opaque", category: "Main layer", materialType: "Concrete", country: "Spain",
  material: "Test fixed reinforced concrete", unit: "m2", defaultThickness: 0.2, editableThickness: false,
  gwpPerDeclaredUnit: 48.5, conversionNumbers: [] };
api.state.materials.push(reinforced);
const reinforcedRow = thicknessRow(reinforced);
reinforcedRow.reinforcedConcreteInputs = { concreteGwpPerM3: 300, thickness: 0.2 };
reinforcedRow.reinforcedConcreteApplied = {
  thickness: 0.2, density: 2400, steelSharePercent: 1.5, steelGwpPerKg: 1.6, concreteGwpPerM2: 60,
};
reinforcedRow.gwpPerDeclaredUnitOverride = 71.52;
const fixedConcreteSnapshot = JSON.stringify(reinforcedRow);
assert.equal(api.setRowThickness(reinforcedRow, 0.3), "quantityM2Fixed");
assert.equal(JSON.stringify(reinforcedRow), fixedConcreteSnapshot);
assert.equal(api.rowDerived(reinforcedRow).thickness, reinforced.defaultThickness);
assert.equal(api.rowDerived(reinforcedRow).quantity, 2);
const noDensity = { ...mass, material: "Test missing density", density: null, conversionNumbers: [] };
api.state.materials.push(noDensity);
const invalidMassRow = thicknessRow(noDensity);
const beforeDensity = JSON.stringify(invalidMassRow);
assert.equal(api.setRowThickness(invalidMassRow, 0.2), "thermalThicknessDensityInvalid");
assert.equal(JSON.stringify(invalidMassRow), beforeDensity);
console.log("PASS: bidirectional shared thickness, material thickness defaults, live brick/shading dimensions, incompatible-unit isolation, exact m3/kg carbon quantities, reinforced concrete, persistence and atomic invalid-input rejection.");
console.log("PASS: 29 Excel columns + Uw, all selections, duplicate-name identity, dependent resets, fossil-only GWP, conversion isolation, facade shares, material edits, ventilated gap.");
const cloneShares = (shares) => JSON.parse(JSON.stringify(shares));
const shares = { Opaque: 33.3, Transparent: 66.7, Shading: 40 };
for (const [types, expected] of [
  [["Opaque"], { Opaque: 100, Transparent: 0, Shading: 0 }],
  [["Transparent"], { Opaque: 0, Transparent: 100, Shading: 0 }],
  [["Opaque", "Transparent"], { Opaque: 33.3, Transparent: 66.7, Shading: 0 }],
  [["Shading"], { Opaque: 0, Transparent: 0, Shading: 40 }],
  [[], { Opaque: 0, Transparent: 0, Shading: 0 }],
]) {
  const rows = types.map((layer) => ({ layer }));
  assert.deepEqual(cloneShares(api.facadeSharesForRows(rows, shares)), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(api.facadeTypesForRows(rows))), types);
}
api.state.rows = [{ layer: "Opaque" }, { layer: "Transparent" }, { layer: "Shading" }];
api.state.facadeShares = cloneShares(shares);
api.syncFacadeShares(["Opaque","Shading"]);
assert.deepEqual(cloneShares(api.state.facadeShares), { Opaque: 50, Transparent: 50, Shading: 40 });
for (const [layer, value] of [["Opaque", 72.5], ["Transparent", 90], ["Opaque", 0], ["Transparent", 100]]) {
  assert.equal(api.setFacadeShare(layer, value), true);
  assert.equal(api.state.facadeShares.Opaque + api.state.facadeShares.Transparent, 100);
  assert.equal(api.state.facadeShares[layer], value);
}
assert.equal(api.setFacadeShare("Shading", 55), true);
assert.equal(api.state.facadeShares.Opaque + api.state.facadeShares.Transparent, 100);
const validShareSnapshot = JSON.stringify(api.state.facadeShares);
for (const value of [NaN, Infinity, -1, 101, null]) {
  assert.equal(api.setFacadeShare("Opaque", value), false);
  assert.equal(JSON.stringify(api.state.facadeShares), validShareSnapshot);
}
const shareInput = { dataset: { facadeShare: "Opaque" }, valueAsNumber: NaN, hasAttribute: () => false,
  setCustomValidity(value) { this.error = value; }, setAttribute() {} };
api.onInput({ target: shareInput });
assert.equal(api.state.facadeShareError, "facadeShareInvalid");
assert.equal(shareInput.error, "facadeShareInvalid");
assert.ok(!api.calculatorWarnings().includes("facadeShareInvalid"));
shareInput.valueAsNumber = 60;
api.onInput({ target: shareInput });
assert.equal(api.state.facadeShareError, "");
assert.equal(api.state.facadeShares.Transparent, 40);
api.state.rows = [{ layer: "Transparent" }];
api.syncFacadeShares();
assert.deepEqual(cloneShares(api.state.facadeShares), { Opaque: 0, Transparent: 100, Shading: 0 });
assert.equal(api.setFacadeShare("Opaque", 20), false);
console.log("PASS: presence-only façade shares, exclusive 100% single type, complementary mixed percentages, shading independence, transitions and explicit invalid-input warnings.");
const supportMaterials = [
  { layer: "Transparent", category: "Glazing", materialType: "Glass", material: "Test glass", country: "Spain", unit: "m2" },
  { layer: "Transparent", category: "Window frame", materialType: "Metal", material: "Test frame", country: "Spain", unit: "m2" },
  { layer: "Transparent", category: "Curtain wall system", materialType: "Metal", material: "Test system", country: "Spain", unit: "m2" },
  { layer: "Shading", category: "Shading", materialType: "Metal", material: "Test shade", country: "Spain", unit: "m2" },
  { layer: "Shading", category: "Substructure", materialType: "Metal", material: "Test shade support", country: "Spain", unit: "m2" },
  { layer: "Opaque", category: "Substructure", materialType: "Metal", material: "Test opaque support", country: "Spain", unit: "m2" },
];
api.state.materials.push(...supportMaterials);
api.state.rows = [{ ...supportMaterials[0], id: 1, material: "" }];
api.state.warningsModalOpen = false;
assert.equal(api.solutionRequirementWarnings().length, 0, "A category alone is not selected glazing");
api.handleRowFieldChange({ dataset: { row: "1", field: "material" }, value: String(api.state.materials.indexOf(supportMaterials[0])) });
assert.equal(api.state.warningsModalOpen, true, "Selecting unsupported glazing opens the popup");
assert.equal(api.state.warningSection, "support");
assert.deepEqual(Array.from(api.calculatorWarnings("support")), ["transparentSupportRequired"]);
assert.ok(!api.calculatorWarnings("general").includes("transparentSupportRequired"));
assert.deepEqual(JSON.parse(JSON.stringify(api.solutionRequirementWarnings())), ["transparentSupportRequired"]);
api.state.rows.push({ ...supportMaterials[1], material: "" });
assert.ok(api.solutionRequirementWarnings().includes("transparentSupportRequired"), "An empty frame category must not fulfil the requirement");
api.state.rows[1] = { ...supportMaterials[1], quantity: 1 };
assert.equal(api.solutionRequirementWarnings().length, 0);
api.state.rows[1] = { ...supportMaterials[2], quantity: 1 };
assert.equal(api.solutionRequirementWarnings().length, 0);
api.state.warningsModalOpen = false;
api.state.rows.push({ ...supportMaterials[3], id: 2, material: "" }, { ...supportMaterials[5], quantity: 1 });
api.handleRowFieldChange({ dataset: { row: "2", field: "material" }, value: String(api.state.materials.indexOf(supportMaterials[3])) });
assert.equal(api.state.warningsModalOpen, true, "Selecting unsupported shading opens the popup");
assert.equal(api.state.warningSection, "support");
assert.ok(!api.calculatorWarnings("general").includes("shadingSupportRequired"));
assert.deepEqual(Array.from(api.solutionRequirementWarnings()), ["shadingSupportRequired"], "Opaque substructure does not support shading");
api.state.rows.push({ ...supportMaterials[4], quantity: 1 });
assert.equal(api.solutionRequirementWarnings().length, 0);
api.state.rows.pop();
assert.equal(api.requireSolutionSupports(), false, "Missing shading support blocks saving");
assert.equal(api.state.warningSection, "support");
api.state.rows = [];
assert.equal(api.solutionRequirementWarnings().length, 0);
api.state.rows = [{ layer: "Transparent", material: "" }];
assert.equal(api.solutionRequirementWarnings().length, 0, "No warning until glazing is selected");
console.log("PASS: selected glazing and shading open a popup when their required support is missing.");

const chooseShade = (field,value) => api.handleRowFieldChange({dataset:{row:"1",field},value});
api.state.rows = [{...api.newRow(),id:1,layer:"Opaque"}];
api.state.facadeShares = {Opaque:100,Transparent:0,Shading:0};
api.state.shading = {type:"continuous"};
chooseShade("layer","Shading");
assert.equal(api.state.facadeShares.Shading,100);
chooseShade("category","Shading");
chooseShade("materialType","Metal");
chooseShade("material",String(api.state.materials.indexOf(supportMaterials[3])));
assert.equal(api.state.rows[0].holesPercent,20);
api.state.rows[0].holesPercent = 35;
api.setFacadeShare("Shading",72);
api.syncFacadeShares();
const changeMode = (value) => api.onChange({target:{id:"shading-type",value,dataset:{}}});
changeMode("continuous");
assert.equal(api.state.rows[0].holesPercent,35);
assert.equal(api.state.facadeShares.Shading,72);
changeMode("slats");
assert.equal(api.state.rows[0].holesPercent,35);
changeMode("continuous");
assert.equal(api.state.rows[0].holesPercent,20);
assert.equal(api.state.facadeShares.Shading,100);

const fireMaterials = [
  { ...supportMaterials[5], material: "Good board", fireReaction: "A2-s1,d0", euroclassSource: "EPD <source>" },
  { ...supportMaterials[5], material: "Inner <panel>", fireReaction: "E" },
  { ...supportMaterials[0], material: "Glass", fireReaction: "A1" },
  { ...supportMaterials[3], material: "Outer shade", fireReaction: "D-s2,d0" },
  { ...supportMaterials[4], material: "Shade support", fireReaction: "F" },
  { ...supportMaterials[5], material: "Unknown board", fireReaction: null },
  database.materials.find((material) => material.material === "Ventilated air gap"),
];
api.state.materials.push(...fireMaterials.filter((material) => !api.state.materials.includes(material)));
api.state.rows = fireMaterials.map((material, index) => ({ ...material, id: index + 1 }));
api.state.activeTab = "calculator";
api.state.fireModalOpen = true;
const fireBody = { innerHTML: "" };
const fireTitle = {};
const fireClose = {};
const fireOverlay = { querySelector: (selector) =>
  selector === ".modal-body" ? fireBody : selector === "#fire-modal-title" ? fireTitle : fireClose };
context.document.querySelector = (selector) => selector === "#fire-modal-overlay" ? fireOverlay : null;
api.renderFireModal();
assert.ok(!fireBody.innerHTML.includes("fireScope") && !fireBody.innerHTML.includes("fireLayerOrder"));
assert.match(fireBody.innerHTML, /EN 13501-1:2018/);
assert.match(fireBody.innerHTML, /exteriorFireClassHeading[\s\S]*fire-grade-unknown[\s\S]*Unknown board/);
assert.match(fireBody.innerHTML, /fireClassHeading[\s\S]*fire-grade-F[\s\S]*Shade support/);
assert.match(fireBody.innerHTML, /Inner &lt;panel&gt;/);
assert.match(fireBody.innerHTML, /D-s2,d0/);
assert.match(fireBody.innerHTML, /<th>euroclassSource<\/th>/);
assert.match(fireBody.innerHTML, /EPD &lt;source&gt;/);
assert.equal((fireBody.innerHTML.match(/<tr>/g) || []).length, fireMaterials.length + 1 + 8 + 4 + 4);
assert.match(fireBody.innerHTML, /<table class="fire-reference" aria-labelledby="fire-reference-heading">/);
assert.equal((fireBody.innerHTML.match(/<th scope="row"><strong class="fire-badge fire-grade-/g) || []).length, 7);
assert.equal((fireBody.innerHTML.match(/<table class="fire-reference"/g) || []).length, 3);
for (const code of ["s1", "s2", "s3", "d0", "d1", "d2"]) {
  assert.ok(fireBody.innerHTML.includes(`<th scope="row">${code}</th>`));
}
assert.ok(fireBody.innerHTML.includes("fireSuffixNote"));
const fireWarnings = api.calculatorWarnings("fire");
assert.ok(fireWarnings.some((warning) => warning.includes("Shade support: fireFNote")));
assert.ok(fireWarnings.some((warning) => warning.includes("Unknown board: fireUnclassifiedNote")));
assert.ok(fireWarnings.some((warning) => warning.includes("Inner <panel>: fireProtectionWarning Good board (A2-s1,d0)")));
assert.ok(fireWarnings.includes("fireGapWarning"));
assert.ok(fireWarnings.includes("fireBarrierWarning"));
assert.ok(fireBody.innerHTML.includes('href="https://www.codigotecnico.org/pdf/Documentos/SI/DBSI.pdf"'));
assert.ok(!fireBody.innerHTML.includes("fireExposedSelection"));
assert.match(fireBody.innerHTML, /class="fire-cell-text" tabindex="0"/);
assert.match(fireBody.innerHTML, /fire-grade-F" title="Shade support"/);
assert.equal(api.fireResultDetails(api.state.rows.map((row) => api.rowDerived(row)))["facade-fire-class"].title, "Shade support");
assert.equal(api.fireResultDetails(api.state.rows.map((row) => api.rowDerived(row)))["exterior-fire-class"].title, "");
assert.ok(!api.calculatorWarnings().some((warning) => fireWarnings.includes(warning)), "Fire warnings must not leak into general warnings");
thermalIconWarnings = ["thermalOmittedWarning", "thermalUwMissing", "thermalOmittedWarning"];
assert.deepEqual(Array.from(api.calculatorWarnings("thermal")), ["thermalOmittedWarning", "thermalUwMissing"]);
assert.ok(!api.calculatorWarnings().includes("thermalOmittedWarning"));
assert.ok(!fireWarnings.includes("thermalOmittedWarning"));
api.state.rows = [];
api.renderFireModal();
assert.match(fireBody.innerHTML, /fire-grade-unknown/);
assert.equal(api.calculatorWarnings("fire").length, 0, "Empty rows are not unclassified fire products");
api.state.rows = [{ ...supportMaterials[2], quantity: 1 }];
assert.ok(api.calculatorWarnings("fire").includes("fireBarrierWarning"), "Curtain wall needs barrier advice without an explicit gap");
assert.ok(!api.calculatorWarnings("fire").includes("fireGapWarning"));
api.state.rows = [{ ...supportMaterials[1], quantity: 1 }];
assert.ok(!api.calculatorWarnings("fire").includes("fireBarrierWarning"), "An ordinary window is not a curtain wall");
api.state.rows = [];
console.log("PASS: visual fire modal includes every façade layer, matching exterior/worst summaries, full declared suffixes, escaped names and empty-state handling.");

const epdMaterials = [
  { ...supportMaterials[5], material: "Generic board", oneClickMaterial: "Calculated average for Spain", epdNumber: "EPD-ES" },
  { ...supportMaterials[5], material: "Foreign board", country: "France", epdNumber: "EPD-FR" },
  { ...supportMaterials[5], material: "No EPD", country: "France", epdNumber: "X" },
  { ...supportMaterials[5], material: "Spanish board", country: " Espa\u00f1a ", epdNumber: "EPD-ES-2" },
];
api.state.materials.push(...epdMaterials);
api.state.rows = epdMaterials.map((material) => ({ ...material, quantity: 1 }));
let epdWarnings = api.calculatorWarnings();
assert.equal(epdWarnings.filter((warning) => warning === "epdGenericWarning").length, 1);
assert.deepEqual(Array.from(epdWarnings.filter((warning) => warning.includes("epdForeignWarning"))),
  ["Foreign board (France): epdForeignWarning"]);
api.state.rows.push({ ...epdMaterials[1], quantity: 1 });
assert.equal(api.calculatorWarnings().filter((warning) => warning.includes("epdForeignWarning")).length, 1);
api.state.rows = [{ ...epdMaterials[3], quantity: 1 }];
assert.equal(api.calculatorWarnings().length, 0, "Specific Spanish EPDs must not trigger generic or foreign notices");
api.state.rows = [];
assert.equal(api.calculatorWarnings().length, 0, "No EPDs are used in an empty solution");
console.log("PASS: selected generic EPDs and foreign geography warn without flagging Spanish products, duplicates or missing EPDs.");

api.state.shading = { type: "slats", depth: 0.3, spacing: 1.2 };
api.state.functionalUnitArea = 3;
api.state.totalFacadeArea = 200;
api.state.facadeShares = { Opaque: 0, Transparent: 0, Shading: 50 };
const shadingPanels = ["Aluminium composite panel", "Bamboo", "Wood plastic composite"].map((name) =>
  database.materials.find((material) => material.layer === "Shading" && material.material === name));
const shadingSupport = database.materials.find((material) => material.layer === "Shading" && material.category.startsWith("Substructure ") && material.unit === "m2");
assert.ok(shadingSupport);
api.state.rows = [...shadingPanels, shadingSupport].map((material, index) => ({
  ...material, id: index + 100, quantity: 999, conversionInputs: {},
}));
const [squarePanel, volumePanel, massPanel, support] = api.state.rows;
const unmodifiedSupport = api.rowDerived(support).quantity;
closeQuantity(api.rowDerived(squarePanel).quantity, 0.75);
closeQuantity(api.rowDerived(volumePanel).quantity, 0.03 * 0.75);
closeQuantity(api.rowDerived(massPanel).quantity, 0.015 * 1490 * 0.75);
closeQuantity(api.rowDerived(squarePanel).gwpA1A3, 24.6 * 0.75);
assert.equal(api.rowDerived(squarePanel).automatic, true);
assert.equal(api.rowDerived(support).quantity, unmodifiedSupport, "Substructure must not be scaled by slat geometry");
const projectGwp = api.grandTotals().project.total;
assert.equal(api.setFunctionalUnitArea(6), true);
closeQuantity(api.rowDerived(squarePanel).quantity, 1.5);
closeQuantity(api.grandTotals().project.total, projectGwp);
assert.equal(api.setRowThickness(volumePanel, 0.06), null);
closeQuantity(api.rowDerived(volumePanel).quantity, 0.06 * 1.5);
const beforeShadingThickness = api.rowDerived(squarePanel);
assert.equal(api.setRowThickness(squarePanel, 0.008), null);
closeQuantity(api.rowDerived(squarePanel).gwpA1A3,beforeShadingThickness.gwpA1A3*2);
closeQuantity(api.rowDerived(squarePanel).quantity,beforeShadingThickness.quantity);
assert.equal(api.setRowThickness(squarePanel,0.004),null);
massPanel.conversionInputs[3] = { density: 1500 };
closeQuantity(api.rowDerived(massPanel).quantity, 0.015 * 1500 * 1.5);
for (const value of [null, 0, -1, NaN, Infinity]) {
  api.state.shading.spacing = value;
  assert.equal(api.rowDerived(squarePanel).quantity, null);
  assert.equal(api.rowDerived(squarePanel).error, "shadingGeometryRequired");
}
api.state.shading.spacing = 1.2;
const missingDensityPanel = { ...shadingPanels[2], material: "No-density slat", density: null };
api.state.materials.push(missingDensityPanel);
assert.equal(api.rowDerived({ ...missingDensityPanel, conversionInputs: {} }).error, "shadingMaterialDataMissing");
api.state.shading.type = "continuous";
assert.equal(api.rowDerived(squarePanel).quantity, 6, "Continuous m² shading retains the fixed-area quantity");
api.state.shading.type = "slats";
closeQuantity(api.rowDerived(squarePanel).quantity, 1.5);
console.log("PASS: shared slat geometry, exact conversion 8/9 quantities for m²/m³/kg, fixed m² thickness, independent supports, area-share single weighting, saved density and explicit missing/invalid data.");
const baseAngleQuantity = api.rowDerived(squarePanel).quantity;
api.state.shading.angle = 60;
closeQuantity(api.rowDerived(squarePanel).quantity,baseAngleQuantity*2);
api.state.shading.angle = -60;
closeQuantity(api.rowDerived(squarePanel).quantity,baseAngleQuantity*2);
const originalShading = api.state.shading;
api.state.shading = {type:"slats",orientation:"both",
  horizontal:{depth:0.3,spacing:1.2,angle:60},vertical:{depth:0.2,spacing:0.5,angle:0}};
closeQuantity(api.rowDerived(squarePanel).quantity,6*0.9);
closeQuantity(api.rowDerived(volumePanel).quantity,0.06*6*0.9);
closeQuantity(api.rowDerived(massPanel).quantity,0.015*1500*6*0.9);
closeQuantity(api.conversionValueForRow(8,squarePanel),0.9);
assert.equal(api.rowDerived(support).quantity,unmodifiedSupport*2);
for (const angle of [90,-90,null,NaN,Infinity,"30"]) {
  api.state.shading.vertical.angle = angle;
  assert.equal(api.rowDerived(squarePanel).quantity,null,"One invalid direction must invalidate the combined quantity");
}
api.state.shading = {...originalShading,angle:0};
console.log("PASS: projected depth and signed inclination scale m²/m³/kg quantities, both directions sum once, conversion 8 agrees, supports remain unchanged and invalid angles are explicit.");
const queryBeforeSliders = context.document.querySelector;
const shadingBeforeSliders = api.state.shading;
api.state.shading = {type:"slats",orientation:"both",
  horizontal:{depth:0.3,spacing:1.2,angle:0},vertical:{depth:0.2,spacing:0.5,angle:0}};
const slatNumber = {dataset:{shadingDirection:"vertical",shadingField:"depth"},valueAsNumber:2.5,
  setCustomValidity(value){this.error=value;},setAttribute(){}};
const slatSlider = {dataset:{shadingDirection:"vertical",shadingSlider:"depth"},valueAsNumber:0.4,max:"5",
  setCustomValidity(value){this.error=value;},setAttribute(){}};
context.document.querySelector = (selector) => selector.includes('data-shading-direction="vertical"')
  ? selector.includes("data-shading-slider") ? slatSlider : slatNumber : null;
api.onInput({target:slatNumber});
assert.equal(slatSlider.value,"2.5");
assert.equal(slatSlider.max,"5","Sliders retain their fixed 0–5 m range");
closeQuantity(api.state.shading.vertical.depth,2.5);
api.onInput({target:slatSlider});
assert.equal(slatNumber.value,"0.40");
assert.equal(slatNumber.error,"");
closeQuantity(api.state.shading.vertical.depth,0.4);
closeQuantity(api.state.shading.horizontal.depth,0.3);
closeQuantity(api.rowDerived(squarePanel).quantity,6*(0.25+0.8));
slatSlider.valueAsNumber=0.3281;
api.onInput({target:slatSlider});
assert.equal(slatNumber.value,"0.35");
closeQuantity(api.state.shading.vertical.depth,0.35);
for(const invalidDimension of [0.33,5.05]) {
  slatNumber.valueAsNumber=invalidDimension;
  api.onInput({target:slatNumber});
  assert.equal(api.state.shading.vertical.depth,null);
  assert.equal(slatNumber.error,"shadingGeometryRequired");
}
slatNumber.valueAsNumber=0;
api.onInput({target:slatNumber});
assert.equal(api.rowDerived(squarePanel).quantity,null);
assert.equal(slatNumber.error,"shadingGeometryRequired");
context.document.querySelector=queryBeforeSliders;
api.state.shading=shadingBeforeSliders;
console.log("PASS: slat sliders and numeric fields synchronize both ways, preserve independent directions and fixed ranges, and recalculate CO₂ with explicit invalid-data errors.");

const grossGwp = api.rowDerived(squarePanel).gwpA1A3;
const grossQuantity = api.rowDerived(squarePanel).quantity;
squarePanel.holesPercent = 30;
for (const share of [0,30,100]) {
  api.state.facadeShares.Shading = share;
  closeQuantity(api.rowDerived(squarePanel).gwpA1A3,grossGwp*0.7);
  closeQuantity(api.rowDerived(squarePanel).quantity,grossQuantity);
}
const supportBeforeHoles = api.rowDerived(support);
support.holesPercent = 90;
assert.equal(api.rowDerived(support).quantity, supportBeforeHoles.quantity);
assert.equal(api.rowDerived(support).gwpA1A3, supportBeforeHoles.gwpA1A3);
squarePanel.holesPercent = 100;
assert.equal(api.rowDerived(squarePanel).gwpA1A3,0);
for (const invalid of [-1,101,NaN,Infinity,"30"]) {
  squarePanel.holesPercent = invalid;
  assert.equal(api.rowDerived(squarePanel).gwpA1A3,null);
  assert.equal(api.rowDerived(squarePanel).error,"shadingHolesInvalid");
}
squarePanel.holesPercent = 30;
api.state.shading.type = "continuous";
for (const share of [30,100]) {
  api.state.facadeShares.Shading = share;
  closeQuantity(api.grandTotals().project.a1a3,
    api.state.rows.reduce((sum,row) => sum+(api.rowDerived(row).gwpA1A3 ?? 0),0)*200*share/100/6);
}
const shadedRows = api.state.rows;
api.state.rows = [support];
const supportGwpPerM2 = api.rowDerived(support).gwpA1A3 / api.state.functionalUnitArea;
assert.ok(supportGwpPerM2 > 0);
for (const coverage of [100, 80, 0]) {
  api.state.facadeShares.Shading = coverage;
  closeQuantity(api.grandTotals().project.a1a3, supportGwpPerM2 * api.state.totalFacadeArea * coverage / 100);
}
api.state.rows = shadedRows;
api.state.facadeShares.Shading = 100;
squarePanel.holesPercent = 0;
assert.ok(api.calculatorWarnings("general").some((warning) => warning.includes("shadingFullOpaqueWarning")));
api.state.rows.push({ ...supportMaterials[4], id: api.state.nextRowId++ });
assert.equal(api.requireSolutionSupports(),true,"Solid shading warnings must not block saving");
api.state.facadeShares.Shading = 30;
assert.ok(!api.calculatorWarnings("general").some((warning) => warning.includes("shadingFullOpaqueWarning")));
console.log("PASS: independent perforation scales GWP once, retains gross quantities, ignores supports, accepts 0/100, rejects invalid inputs and preserves shading-share weighting.");

for (const category of ["Substructure heavy shading", "Substructure light shading"]) {
  const material = database.materials.find((item) => item.layer === "Shading" && item.category === category);
  api.state.rows = [{ ...shadingPanels[0], id: 1 }, { ...material, id: 2 }];
  assert.equal(api.solutionRequirementWarnings().length, 0, `${category} satisfies the shading support requirement`);
}
const epdMaterial = { ...shadingPanels[0], material: 'Panel <A> "name"', oneClickMaterial: "Do not use this name", epdNumber: "DO-NOT-DISPLAY-EPD-ID", epdPdf: null };
api.state.materials.push(epdMaterial);
api.state.rows = [{ ...epdMaterial, id: 1 }, { ...shadingPanels[1], id: 2 }];
api.state.epdRowId = null;
let epdBody = api.epdModalContent();
assert.equal((epdBody.match(/N\/A: consulted 10\/2026/g) || []).length, 3);
assert.match(epdBody, /Panel &lt;A&gt; &quot;name&quot;/);
assert.doesNotMatch(epdBody, /DO-NOT-DISPLAY-EPD-ID|Do not use this name|<iframe/);
assert.match(epdBody, /python tools\/link_epds\.py/);
epdMaterial.epdPdf = "assets/epds/panel.pdf?a=1&b=2";
epdBody = api.epdModalContent();
assert.match(epdBody, /<iframe src="http:\/\/localhost:8765\/assets\/epds\/panel\.pdf\?a=1&amp;b=2"/);
assert.match(epdBody, /target="_blank" rel="noopener noreferrer"/);
api.state.epdRowId = 2;
assert.doesNotMatch(api.epdModalContent(), /<iframe/);
assert.equal(api.epdReference({ epdPdf: "https://example.test/epd.PDF" }).url, "https://example.test/epd.PDF");
for (const epdPdf of ["javascript:alert(1)", "data:application/pdf;base64,x", "https://example.test/not-pdf.html", "http://example.test/panel.pdf", "https://user:password@example.test/panel.pdf", "https://[invalid", 7]) {
  const reference = api.epdReference({ epdPdf });
  assert.equal(reference.url, null);
  assert.equal(reference.error, "epdInvalidPdf");
}
epdMaterial.epdPdf = "javascript:alert(1)";
api.state.epdRowId = 1;
epdBody = api.epdModalContent();
assert.match(epdBody, /role="alert">epdInvalidPdf/);
assert.doesNotMatch(epdBody, /<iframe/);
api.state.rows = [];
assert.match(api.epdModalContent(), /epdEmpty/);
assert.doesNotMatch(api.epdModalContent(), /N\/A: consulted 10\/2026|<iframe/);
console.log("PASS: new support categories, EPD per-layer Material labels, exact missing-PDF message, PDF selection, escaped names/URLs, explicit invalid references and empty state.");
const linkedEpdMaterials=["Clay brick","Timber sandwich panel","HPL board","Rock Wool"].map(name=>database.materials.find(m=>m.material===name));
assert.ok(api.epdReference(linkedEpdMaterials[3]).url.endsWith("/EPD-IES-0028166_001.pdf"),
  "Updated Rockwool must open the Acurock 231 EPD, not the former SWP 380 PDF");
api.state.rows=linkedEpdMaterials.map((material,index)=>({...material,id:3000+index}));
for(const row of api.state.rows) {
  api.state.epdRowId=row.id;
  const reference=api.epdReference(row);
  assert.equal(reference.error,null);
  assert.ok(reference.url);
  const localPdf=path.join(root,decodeURIComponent(new URL(reference.url).pathname).slice(1));
  assert.ok(fs.existsSync(localPdf),"Each selected EPD must resolve to an existing repository PDF");
  const html=api.epdModalContent();
  assert.ok(html.includes(`href="${reference.url}" target="_blank"`));
  assert.ok(html.includes(`<iframe src="${reference.url}"`));
  assert.ok(html.includes(`<h4>${row.material}</h4>`));
}
console.log("PASS: selected materials open their actual EPD PDFs, including normalized identifiers and encoded spaces, commas and registered symbols.");
api.state.functionalUnitArea=1;
const ceramicMaterial=database.materials.find(m=>m.material==="Ceramic"&&m.layer==="Shading");
const ceramicRow={...ceramicMaterial,id:2001,quantity:null,holesPercent:20};
api.state.rows=[ceramicRow];
for(const type of ["continuous","slats"]) {
  api.state.shading={type,depthMode:"real",orientation:"horizontal",depth:0.2,spacing:0.5,angle:0};
  ceramicRow.thickness=null;
  const baseline=api.rowDerived(ceramicRow);
  assert.equal(api.setRowThickness(ceramicRow,ceramicMaterial.defaultThickness*2),null);
  closeQuantity(api.rowDerived(ceramicRow).gwpA1A3,baseline.gwpA1A3*2);
  closeQuantity(api.rowDerived(ceramicRow).quantity,baseline.quantity);
  assert.equal(api.rowDerived(ceramicRow).gwpPerDeclaredUnit,ceramicMaterial.gwpPerDeclaredUnit);
  if(type==="slats") for(const angle of [-90,0,90]) {
    api.state.shading.angle=angle;
    closeQuantity(api.rowDerived(ceramicRow).gwpA1A3,baseline.gwpA1A3*2);
  }
}
const missingReference=database.materials.find(m=>m.material==="Building Integrated Photovoltaic BIPV"&&m.category==="Shading");
const referenceRow={...missingReference,id:2002,quantity:null};
api.state.rows=[referenceRow];
const referenceBaseline=api.rowDerived(referenceRow).gwpA1A3;
assert.equal(api.setRowThickness(referenceRow,0.02),"shadingThicknessReferenceRequired");
referenceRow.shadingReferenceThickness=0.01;
assert.equal(api.setRowThickness(referenceRow,0.02),null);
closeQuantity(api.rowDerived(referenceRow).gwpA1A3,referenceBaseline*2);
const restoredReference={...missingReference};
api.restoreConversionSettings(restoredReference);
closeQuantity(restoredReference.thickness,0.02);
closeQuantity(restoredReference.shadingReferenceThickness,0.01);
for(const panel of [shadingPanels[1],shadingPanels[2]]) {
  const row={...panel,id:2003,quantity:null,conversionInputs:{}};
  api.state.rows=[row];
  const initial=api.rowDerived(row).gwpA1A3;
  assert.equal(api.setRowThickness(row,panel.defaultThickness*2),null);
  closeQuantity(api.rowDerived(row).gwpA1A3,initial*2);
}
console.log("PASS: shading thickness scales m²/m³/kg GWP exactly once, preserves declared factors and perforation, supports ±90° with fixed real width, and persists explicit missing-EPD thickness references.");
const textiles=database.materials.filter(m=>m.layer==="Shading"&&m.materialType==="Textile");
assert.deepEqual(textiles.map((material) => material.material).sort(), ["High tenacity polyester fabric", "PTFE"]);
api.state.shading={type:"continuous",depthMode:"real"};
for(let index=0;index<textiles.length;index++){
  const row=api.newRow();
  api.state.rows=[row];
  selectMaterial(row,textiles[index]);
  assert.equal(api.rowDerived(row).material,textiles[index]);
  const legacy = { ...row, material: "Textile", oneClickMaterial: textiles[index].oneClickMaterial };
  assert.equal(api.rowDerived(legacy).material, textiles[index]);
  assert.equal(api.rowDerived({ ...legacy, oneClickMaterial: undefined }).material, null);
  assert.equal(api.setRowThickness(row,textiles[index].defaultThickness*(index+2)),null);
  closeQuantity(api.rowDerived(row).gwpA1A3,textiles[index].gwpPerDeclaredUnit*(index+2)*0.8);
  assert.equal(api.epdReference(api.rowDerived(row).material).url,new URL(textiles[index].epdPdf,context.document.baseURI).href);
}
for(let index=0;index<textiles.length;index++){
  const row=api.newRow();
  api.state.rows=[row];
  selectMaterial(row,textiles[index]);
  closeQuantity(row.thickness,textiles[index].defaultThickness*(index+2));
}
assert.equal(context.window.calc.findMaterial(textiles,"Textile","Spain",{layer:"Shading"}),null,
  "An ambiguous old textile selection must not silently use the first product");
const newMullion=database.materials.find(m=>m.category==="Curtain wall moullions and transoms");
api.state.rows=[{...supportMaterials[0],id:8000},{...newMullion,id:8001}];
assert.equal(api.solutionRequirementWarnings().length,0);
console.log("PASS: both same-country textiles retain their exact carbon factor, EPD and independent saved thickness; renamed mullions satisfy transparent support requirements.");
const modalRow={...ceramicMaterial,id:9101,quantity:null,thickness:null,holesPercent:0};
api.state.rows=[modalRow];
api.state.functionalUnitArea=1;
api.state.shading={type:"slats",depthMode:"real",orientation:"vertical",depth:0.6,spacing:2,angle:0};
const modalQuantity={textContent:""},modalGwp={textContent:""},modalNote={hidden:true,textContent:""};
const modalApply={dataset:{action:"apply-shading-thickness",row:String(modalRow.id)},disabled:false,
  closest:()=>modalCard};
const modalThickness={dataset:{shadingThickness:String(modalRow.id)},valueAsNumber:0.036,
  hasAttribute:key=>key==="data-shading-thickness",closest:()=>modalCard,
  setCustomValidity(message){this.error=message;},setAttribute(){}};
const modalCard={querySelector:selector=>({
  "[data-shading-thickness]":modalThickness,
  "[data-shading-quantity]":modalQuantity,
  "[data-shading-gwp]":modalGwp,
  "[data-shading-thickness-error]":modalNote,
  "[data-action='apply-shading-thickness']":modalApply,
})[selector]??null};
const originalModalQuery=context.document.querySelector;
context.document.querySelector=selector=>selector===`[data-shading-thickness-error="${modalRow.id}"]`?modalNote:null;
api.onInput({target:modalThickness});
closeQuantity(modalRow.thickness,0.036);
assert.equal(modalQuantity.textContent,"0.30");
assert.equal(modalGwp.textContent,"5.85");
assert.equal(modalApply.disabled,false);
modalThickness.valueAsNumber=0;
api.onInput({target:modalThickness});
closeQuantity(modalRow.thickness,0.036);
assert.equal(modalQuantity.textContent,"-");
assert.equal(modalApply.disabled,true);
assert.equal(modalNote.hidden,false);
modalThickness.valueAsNumber=0.018;
api.onInput({target:modalThickness});
assert.equal(modalGwp.textContent,"2.93");
api.state.convModalRowId=modalRow.id;
api.onClick({target:{closest:selector=>selector==="[data-action]"?modalApply:null}});
assert.equal(api.state.convModalRowId,null);
context.document.querySelector=originalModalQuery;
console.log("PASS: shading modal thickness updates exact quantity/GWP, rejects invalid values without changing saved thickness, and applies/closes for declared-m² materials.");
const ceramicPanel=database.materials.find(material=>material.materialId==="O_EF_22");
assert.equal(ceramicPanel.defaultThickness,0.018);
assert.equal(ceramicPanel.editableThickness,true);
const ceramicPanelRow={...ceramicPanel,id:9201,quantity:null,thickness:null,holesPercent:80};
api.state.rows=[ceramicPanelRow];
api.state.functionalUnitArea=1;
const originalPanel=api.rowDerived(ceramicPanelRow);
closeQuantity(originalPanel.thickness,0.018);
closeQuantity(originalPanel.gwpA1A3,19.5);
assert.equal(api.setRowThickness(ceramicPanelRow,0.036),null);
const thickerPanel=api.rowDerived(ceramicPanelRow);
closeQuantity(thickerPanel.quantity,1);
closeQuantity(thickerPanel.gwpPerDeclaredUnit,19.5);
closeQuantity(thickerPanel.gwpA1A3,39);
closeQuantity(context.window.thermal.opaque([thickerPanel]).resistance,0.17+0.036);
assert.equal(api.setRowThickness(ceramicPanelRow,0),"thermalThicknessInvalid");
closeQuantity(ceramicPanelRow.thickness,0.036);
const restoredPanel={...ceramicPanel,id:9202,quantity:null};
api.restoreConversionSettings(restoredPanel);
closeQuantity(api.rowDerived(restoredPanel).thickness,0.036);
api.state.functionalUnitArea=2.5;
closeQuantity(api.rowDerived(restoredPanel).quantity,2.5);
closeQuantity(api.rowDerived(restoredPanel).gwpA1A3,97.5);
console.log("PASS: O_EF_22 defaults to 18 mm; editable thickness scales GWP exactly once, preserves the EPD factor and gross area, updates thermal resistance, persists and rejects zero.");
const timberSandwich=database.materials.find(material=>material.material==="Timber sandwich panel");
const timberSandwichRow={...timberSandwich,id:9301,quantity:null,thickness:null};
api.state.rows=[timberSandwichRow];
api.state.functionalUnitArea=1;
const referenceTimber=api.rowDerived(timberSandwichRow);
closeQuantity(referenceTimber.thickness,0.35);
closeQuantity(referenceTimber.gwpA1A3,9.93);
const referenceTimberU=context.window.thermal.opaque([referenceTimber]).u;
assert.equal(api.setRowThickness(timberSandwichRow,0.7),null);
const doubledTimber=api.rowDerived(timberSandwichRow);
closeQuantity(doubledTimber.quantity,1);
closeQuantity(doubledTimber.gwpPerDeclaredUnit,9.93);
closeQuantity(doubledTimber.gwpA1A3,19.86);
closeQuantity(context.window.thermal.opaque([doubledTimber]).u,1/(0.17+0.7/0.067));
assert.ok(context.window.thermal.opaque([doubledTimber]).u<referenceTimberU);
const restoredTimber={...timberSandwich,id:9302,quantity:null};
api.restoreConversionSettings(restoredTimber);
closeQuantity(api.rowDerived(restoredTimber).thickness,0.7);
console.log("PASS: timber sandwich thickness updates GWP proportionally and U through its equivalent conductivity, preserves gross m² quantity and EPD factor, and survives saved-settings restoration.");

const priceEngine = context.window.calc;
for (const [raw, value, unit] of [["31,36 €/kg", 31.36, "kg"], ["30.56 €/m³", 30.56, "m3"],
  ["12 €/m^2", 12, "m2"], [0, 0, "m2"]]) {
  const parsed = priceEngine.parsePrice(raw, "m2");
  assert.equal(parsed.error, null);
  assert.equal(parsed.value, value);
  assert.equal(parsed.unit, unit);
}
assert.equal(priceEngine.parsePrice("30,56 €/m4", "m2").error, "priceUnitUnsupported");
assert.equal(priceEngine.parsePrice("-5 €/m2", "m2").error, "priceInvalid");
assert.equal(priceEngine.parsePrice("free", "m2").error, "priceInvalid");
for (const missing of [null, "", "X"]) assert.equal(priceEngine.parsePrice(missing, "m2").error, "priceUnavailable");
for (const [id, oldName] of [["O_EF_14", "Glass fibre reinforced concrete (GFRC) panel"],
  ["S_SH_05", "Glass fibre reinforced concrete (GFRC) lattice"]]) {
  const updated = database.materials.find((material) => material.materialId === id);
  const legacyRow = { ...updated, material: oldName, thickness: 0.03, quantity: null };
  assert.equal(api.rowDerived(legacyRow).material, updated, "Saved solutions retain the same product after the Excel GRC rename");
  assert.equal(api.rowDerived(legacyRow).thickness, id === "S_SH_05" ? 0.03 : updated.defaultThickness);
}
assert.equal(priceEngine.priceQuantity({ unit: "m2", defaultThickness: 0.1, density: null, massPerUnit: null }, 1, "kg"), null,
  "Do not invent mass when a price conversion has no density or reference mass");

const priceBase = { layer: "Opaque", category: "Main layer", materialType: "Other", country: "Spain",
  defaultThickness: 0.1, density: 1000, massPerUnit: 100, editableThickness: true,
  unit: "m3", gwpPerDeclaredUnit: 0, conversionNumbers: [1], serviceLife: 50, pricePerDeclaredUnit: "2 €/kg" };
const priceMaterials = [
  { ...priceBase, material: "Price volume" },
  { ...priceBase, material: "Price area reference", pricePerDeclaredUnit: "20 €/m2" },
  { ...priceBase, material: "Price mass", unit: "kg", conversionNumbers: [3], pricePerDeclaredUnit: "500 €/m3" },
  { ...priceBase, material: "Price editable area", unit: "m2", conversionNumbers: [], priceKeepSourceUnit: true },
  { ...priceBase, material: "Price opaque", unit: "m2", conversionNumbers: [], pricePerDeclaredUnit: "100 €/m2" },
  { ...priceBase, layer: "Transparent", category: "Glazing", material: "Price glass", unit: "m2",
    conversionNumbers: [], pricePerDeclaredUnit: "200 €/m2" },
  { ...priceBase, layer: "Shading", category: "Shading", material: "Price slats" },
  { ...priceBase, material: "Price cross-unit area", unit: "m2", conversionNumbers: [],
    defaultThickness: 0.004, pricePerDeclaredUnit: "30,56 €/m3" },
  { ...priceBase, material: "Price invalid unit", unit: "m2", conversionNumbers: [],
    pricePerDeclaredUnit: "30,56 €/m4" },
];
api.state.materials.push(...priceMaterials);
api.state.functionalUnitArea = 1;
api.state.totalFacadeArea = 100;
api.state.functionalUnitError = "";
api.state.facadeShareError = "";
api.state.shading = { type: "continuous" };
api.state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
const priceRow = (material) => ({ ...material, quantity: null, thickness: null });
const volumePrice = priceRow(priceMaterials[0]);
closeQuantity(api.priceForRow(volumePrice).cost, 200);
volumePrice.thickness = 0.2;
closeQuantity(api.priceForRow(volumePrice).cost, 400);
assert.equal(api.rowDerived(volumePrice).gwpA1A3, 0, "Price must not divide by a zero GWP factor");
const areaReferencePrice = priceRow(priceMaterials[1]);
closeQuantity(api.priceForRow(areaReferencePrice).cost, 20);
areaReferencePrice.thickness = 0.2;
closeQuantity(api.priceForRow(areaReferencePrice).cost, 40);
closeQuantity(api.priceForRow(priceRow(priceMaterials[2])).cost, 50);
const editableAreaPrice = priceRow(priceMaterials[3]);
closeQuantity(api.priceForRow(editableAreaPrice).cost, 200);
editableAreaPrice.thickness = 0.2;
closeQuantity(api.priceForRow(editableAreaPrice).cost, 400, "Editable m2 thickness must scale price only once");
const ordinaryComposite = priceMaterials[7];
closeQuantity(api.priceForRow(priceRow(ordinaryComposite)).cost, 0.12224, "Respect source €/m3 despite GWP being declared per m2");
const invalidPriceMaterial = priceMaterials[8];
assert.equal(api.priceForRow(priceRow(invalidPriceMaterial)).error, "priceUnitUnsupported");

api.state.functionalUnitArea = 2;
api.state.totalFacadeArea = 1000;
api.state.rows = priceMaterials.slice(4, 6).map(priceRow);
api.state.facadeShares = { Opaque: 60, Transparent: 40, Shading: 0 };
closeQuantity(api.priceTotals().intensity, 140);
assert.ok(api.priceModalContent().includes("42.86%") && api.priceModalContent().includes("57.14%"),
  "Layer cost percentages include opaque and transparent façade shares");
api.state.totalFacadeArea = 10;
closeQuantity(api.priceTotals().intensity, 140, "A larger project must not change its unit price");
api.state.materials.push({ ...priceMaterials[5], material: "Missing price", pricePerDeclaredUnit: null });
api.state.rows[1] = { ...priceRow(priceMaterials[5]), material: "Missing price" };
closeQuantity(api.priceTotals().intensity, 60, "Missing costs no longer block the known partial subtotal");
assert.equal(api.priceTotals().complete, false);
assert.equal(api.priceTotals().missing.length, 1);
assert.equal(api.priceTotals().missing[0].row.material, "Missing price");
assert.ok(api.priceModalContent().includes('class="price-missing-row"'));
api.state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
closeQuantity(api.priceTotals().intensity, 100, "A zero-area component contributes zero");
api.state.facadeShareError = "facadeShareInvalid";
assert.equal(api.priceTotals().intensity, null);
api.state.facadeShareError = "";

api.state.rows = [priceRow(priceMaterials[6])];
api.state.facadeShares = { Opaque: 0, Transparent: 0, Shading: 40 };
api.state.shading = { type: "slats", depthMode: "real", orientation: "both",
  horizontal: { depth: 0.2, spacing: 0.5, angle: 45 }, vertical: { depth: 0.3, spacing: 0.5, angle: 0 } };
api.state.rows[0].holesPercent = 25;
closeQuantity(api.priceTotals().intensity, 150, "Both slat directions and perforations must apply once, without an extra coverage factor");
api.state.rows[0].thickness = 0.2;
closeQuantity(api.priceTotals().intensity, 300);
api.state.shading = { type: "continuous" };
api.state.rows[0].thickness = null;
closeQuantity(api.priceTotals().intensity, 60, "Continuous shading uses its independent 40% coverage");
api.state.rows[0].holesPercent = 101;
assert.equal(api.priceTotals().intensity, null);

api.state.functionalUnitArea = 1;
api.state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
api.state.rows = [editableAreaPrice];
const priceHtml = api.priceModalContent();
assert.ok(priceHtml.includes('class="price-source">2 €/kg</td>'), "Purple source display must retain its unconverted value and unit");
closeQuantity(api.priceTotals().intensity,400,"The internally converted purple contribution must still be included");
assert.ok(priceHtml.includes("100.00%"));
assert.ok(priceHtml.includes("50.00 priceYears"));
assert.ok(!/priceLifecycleWarning|priceSourceKept|priceIncomplete|priceConversionNote|thermalStatus/.test(priceHtml));
assert.ok(priceHtml.includes("pricePercent"));
api.state.rows = [priceRow(database.materials.find((material) => material.materialId === "O_EF_22"))];
assert.ok(api.priceModalContent().includes("priceLifeBuilding"));
api.state.rows = [priceRow(invalidPriceMaterial)];
assert.ok(api.priceModalContent().includes("priceUnitUnsupported"));
api.state.rows = [];
assert.equal(api.priceTotals().intensity, null);
console.log("PASS: explicit price units, reference conversions, purple source display with included normalized contributions, zero-GWP independence, live thickness, combined slats/perforations/shares, service lives and incomplete totals.");

api.state.materials = JSON.parse(fs.readFileSync(path.join(root, "data", "materials.json"), "utf8")).materials;
const scoredMaterial = (id) => api.state.materials.find((material) => material.materialId === id);
for (const [raw, expectedScore] of [
  [" HIGH ", "high"], ["Very   HIGH", "very high"], ["Medium", "medium"], ["Medum", "medium"],
  ["Low", "low"], ["Very low", "very low"], ["X", null], ["", null], [null, null], [2, null],
]) assert.equal(api.carbonScore({ rank: raw }), expectedScore);
let alternatives = api.carbonAlternatives(scoredMaterial("O_IF_02"));
assert.equal(alternatives[0].material, null, "Do not offer plasterboard or lime render as Medium paint");
assert.equal(alternatives[1].material.materialId, "O_IF_07");
alternatives = api.carbonAlternatives(scoredMaterial("O_EF_07"));
assert.equal(alternatives[0].material.materialId, "O_EF_19", "Prefer same-use mortar/render");
assert.equal(alternatives[1].material.materialId, "O_EF_11");
alternatives = api.carbonAlternatives(scoredMaterial("O_EF_14"));
assert.ok(alternatives.every(({ material }) => material?.category === "Exterior finish" && material.layer === "Opaque"));
assert.notEqual(alternatives[0].material.materialType, scoredMaterial("O_EF_14").materialType,
  "Exterior finishes may offer a different material type when no Medium exists in the same type");
assert.equal(alternatives[1].material.materialId, "O_EF_21", "Exterior panels must not fall back to Low clay mortar");
assert.equal(api.carbonAlternatives(scoredMaterial("O_EF_05"))[0].material.materialId, "O_EF_04",
  "Recycled aluminium is now Medium, not Low");
assert.equal(api.carbonScore(scoredMaterial("O_EF_13")), "medium");
assert.equal(scoredMaterial("O_EF_13").rank, "Medum");
const groupedMaterials = api.state.materials;
api.state.materials = groupedMaterials.filter((material) => !["O_EF_11", "O_EF_19"].includes(material.materialId));
assert.ok(api.carbonAlternatives(scoredMaterial("O_EF_07")).every(({ material }) => material === null),
  "Mortars without classified mortar alternatives must not fall back to exterior panels or blocks");
api.state.materials = groupedMaterials;
alternatives = api.carbonAlternatives(scoredMaterial("O_IF_03"));
assert.equal(alternatives[0].material.materialId, "O_IF_06", "Gypsum plaster compares with lime plaster, not gypsum board");
assert.equal(alternatives[1].material.materialId, "O_IF_01", "Gypsum and clay plasters compare across Material types");
alternatives = api.carbonAlternatives(scoredMaterial("O_IF_01"));
assert.equal(alternatives[1].material.materialId, "O_IF_10", "Clay plaster compares with the newly added gypsum plaster");
alternatives = api.carbonAlternatives(scoredMaterial("O_IF_04"));
assert.equal(alternatives[0].material.materialId, "O_IF_05");
assert.equal(alternatives[1].material.materialId, "O_IF_08", "Plasterboard must not be mistaken for wet-applied plaster");
assert.ok(api.carbonAlertContent(scoredMaterial("O_EF_07")).includes("carbonGroupMortars"));
assert.ok(api.carbonAlertContent(scoredMaterial("O_IF_03")).includes("carbonGroupPlasters"));
alternatives = api.carbonAlternatives(scoredMaterial("T_GZ_06"));
assert.equal(api.carbonScore(alternatives[0].material), "medium");
assert.equal(alternatives[1].material, null, "Do not invent Low glazing");
for (const id of ["O_TR_03", "T_EF_01"]) {
  assert.ok(api.carbonAlternatives(scoredMaterial(id)).every(({ material }) => material === null),
    "Do not substitute ordinary paint for intumescent protection or opaque products for transparent products");
}
assert.ok(api.carbonAlertContent(scoredMaterial("O_IF_02")).includes("carbonAlertUnavailable"));
assert.ok(!api.carbonAlertContent(scoredMaterial("T_GZ_06")).includes("carbonComparisonBasis"));
assert.ok(!api.carbonAlertContent(scoredMaterial("T_GZ_06")).includes("carbonAlertCaution"));

const carbonFixtures = [
  { ...priceBase, materialId: "TEST_HIGH", category: "Carbon test", materialType: "Metal", material: "High option", rank: "Very high" },
  { ...priceBase, materialId: "TEST_MEDIUM", category: "Carbon test", materialType: "Metal",
    material: "Medium same type", rank: "Medium", unit: "kg", gwpPerDeclaredUnit: 999 },
  { ...priceBase, materialId: "TEST_OTHER", category: "Carbon test", materialType: "Other",
    material: "Medium other type", rank: "Medium", unit: "m2", gwpPerDeclaredUnit: 0.001 },
  { ...priceBase, materialId: "TEST_LOW_A", category: "Carbon test", materialType: "Wood/timber",
    material: "Alternative <wood>", oneClickMaterial: "Specific low product A", rank: "Low" },
  { ...priceBase, materialId: "TEST_LOW_B", category: "Carbon test", materialType: "Wood/timber",
    material: "Alternative <wood>", oneClickMaterial: "Specific low product B", rank: "Low" },
];
api.state.materials.push(...carbonFixtures);
assert.equal(api.carbonAlternatives(carbonFixtures[0])[0].material, carbonFixtures[1],
  "Prefer compatible type rather than comparing raw GWP factors across kg and m2");
assert.ok(api.carbonAlertContent(carbonFixtures[0]).includes("Alternative &lt;wood&gt;"));
assert.ok(!api.carbonAlertContent(carbonFixtures[0]).includes("Alternative <wood>"));
const carbonRow = { ...api.newRow(), ...carbonFixtures[0], id: 9901, quantity: 99, thickness: 0.9,
  conversionInputs: { 1: { thickness: 0.9 } }, gwpPerDeclaredUnitOverride: 88 };
api.state.rows = [carbonRow];
api.state.activeTab = "calculator";
api.handleRowFieldChange({ dataset: { row: "9901", field: "material" }, value: String(api.state.materials.indexOf(carbonFixtures[0])) });
assert.equal(api.state.carbonAlertRowId, 9901, "An explicit Very high material choice opens the warning");
assert.equal(carbonRow.quantity, null);
api.closeCarbonAlert();
api.renderCarbonAlert();
assert.equal(api.state.carbonAlertRowId, null, "Rerendering must not reopen an acknowledged warning");
assert.equal(api.rowDerived(carbonRow).material, carbonFixtures[0], "Dismissing never replaces the material");
api.handleRowFieldChange({ dataset: { row: "9901", field: "material" }, value: String(api.state.materials.indexOf(carbonFixtures[0])) });
assert.throws(() => api.useCarbonAlternative(api.state.materials.indexOf(scoredMaterial("O_IF_07"))), /carbonAlertStale/);
api.useCarbonAlternative(api.state.materials.indexOf(carbonFixtures[3]));
assert.equal(carbonRow.materialType, "Wood/timber", "Voluntary replacement updates dependent selector identity");
assert.equal(carbonRow.oneClickMaterial, "Specific low product A", "Preserve identity of duplicate material names");
assert.equal(api.rowDerived(carbonRow).material, carbonFixtures[3]);
assert.equal(carbonRow.quantity, null);
assert.equal(carbonRow.thickness, null);
assert.equal(carbonRow.gwpPerDeclaredUnitOverride, null);
assert.equal(api.state.carbonAlertRowId, null, "Low replacement must not open another warning");
for (const id of ["O_IF_02", "O_IF_07", "O_EF_22", "O_ML_07", "O_TR_02"]) {
  const material = scoredMaterial(id);
  for (const key of ["layer", "category", "materialType"]) carbonRow[key] = material[key];
  api.handleRowFieldChange({ dataset: { row: "9901", field: "material" }, value: String(api.state.materials.indexOf(material)) });
  assert.equal(api.state.carbonAlertRowId, ["O_IF_02", "O_ML_07"].includes(id) ? 9901 : null, `${material.rank}: selection trigger`);
}
console.log("PASS: source Carbon score, same-use alternatives, paints, missing classifications, mixed EPD units, explicit selection lifecycle and voluntary identity-safe replacement.");

const metricMaterials = [
  { ...priceBase, materialId: "METRIC_HIGH", category: "Carbon metric test", material: "Metric volume",
    rank: "High", defaultThickness: 0.2, gwpPerDeclaredUnit: 100 },
  { ...priceBase, materialId: "METRIC_MEDIUM", category: "Carbon metric test", material: "Metric mass",
    rank: "Medium", unit: "kg", defaultThickness: 0.05, conversionNumbers: [3], gwpPerDeclaredUnit: 0.1 },
  { ...priceBase, materialId: "METRIC_LOW", category: "Carbon metric test", material: "Metric area",
    rank: "Low", unit: "m2", defaultThickness: 0.01, conversionNumbers: [], gwpPerDeclaredUnit: 5 },
];
api.state.materials.push(...metricMaterials);
const metricRow = { ...api.newRow(), ...metricMaterials[0], id: 9940, thickness: 0.4, quantity: null, conversionInputs: {} };
api.state.rows = [metricRow];
api.state.functionalUnitArea = 1;
api.state.shading = { type: "continuous" };
const nextRowBeforeComparison = api.state.nextRowId;
const mediumComparison = api.carbonComparison(metricRow, metricMaterials[1]);
closeQuantity(mediumComparison.reference, 40, "Use current selected thickness rather than its database default");
closeQuantity(mediumComparison.alternative, 7.185, "Convert kg to the calculator's mass per m2 at the alternative's default thickness");
closeQuantity(mediumComparison.reduction, 82.0375);
const lowComparison = api.carbonComparison(metricRow, metricMaterials[2]);
closeQuantity(lowComparison.alternative, 5);
closeQuantity(lowComparison.reduction, 87.5);
assert.equal(api.state.nextRowId, nextRowBeforeComparison, "Comparison must not create calculator rows");
const comparisonHtml = api.carbonAlertContent(metricMaterials[0], metricRow);
assert.ok(comparisonHtml.includes("82.04%") && comparisonHtml.includes("87.50%"));
assert.equal((comparisonHtml.match(/width:100\.00000%/g) || []).length, 2, "Both reference bars use one scale");
assert.ok(comparisonHtml.includes("width:17.96250%") && comparisonHtml.includes("width:12.50000%"));
assert.ok(comparisonHtml.includes("40.00 kgCO₂e/m²") && comparisonHtml.includes("7.19 kgCO₂e/m²"));
assert.ok(api.setFunctionalUnitArea(5));
api.state.totalFacadeArea = 10000;
api.state.facadeShares = { Opaque: 25, Transparent: 75, Shading: 0 };
closeQuantity(api.carbonComparison(metricRow, metricMaterials[1]).reduction, 82.0375,
  "Reference unit, project area and façade shares must not change this per-layer percentage");

const edgeMaterials = [
  { ...metricMaterials[2], materialId: "METRIC_INCREASE", material: "Metric increase", gwpPerDeclaredUnit: 60 },
  { ...metricMaterials[2], materialId: "METRIC_NEGATIVE", material: "Metric negative", gwpPerDeclaredUnit: -10 },
  { ...metricMaterials[2], materialId: "METRIC_MISSING", material: "Metric missing", gwpPerDeclaredUnit: null },
  { ...metricMaterials[1], materialId: "METRIC_NO_THICKNESS", material: "Metric no thickness", defaultThickness: null },
];
api.state.materials.push(...edgeMaterials);
const increasedComparison = api.carbonComparison(metricRow, edgeMaterials[0]);
closeQuantity(increasedComparison.reduction, -50, "A qualitative Low score does not guarantee a numeric reduction");
const increaseHtml = api.carbonComparisonChart(increasedComparison, "low", { extent: 60, signed: false });
assert.ok(increaseHtml.includes('class="carbon-reduction increased"') && increaseHtml.includes("carbonComparisonIncrease"));
const negativeComparison = api.carbonComparison(metricRow, edgeMaterials[1]);
closeQuantity(negativeComparison.reduction, 125);
assert.ok(api.carbonComparisonChart(negativeComparison, "low", { extent: 40, signed: true })
  .includes("left:37.50000%;width:12.50000%"), "Negative GWP must draw left of zero, not be clamped away");
for (const gwpPerDeclaredUnitOverride of [0, -100]) {
  const unavailable = api.carbonComparison({ ...metricRow, gwpPerDeclaredUnitOverride }, metricMaterials[2]);
  assert.equal(unavailable.reduction, null);
  assert.equal(unavailable.error, "carbonComparisonPositiveReference");
}
assert.equal(api.carbonComparison(metricRow, edgeMaterials[2]).alternative, null);
assert.equal(api.carbonComparison(metricRow, edgeMaterials[2]).reduction, null, "Missing fossil GWP is not zero");
assert.equal(api.carbonComparison(metricRow, edgeMaterials[3]).error, "carbonComparisonThicknessMissing",
  "Do not invent a default thickness from a generic conversion helper");
api.state.functionalUnitArea = 0;
const invalidAreaComparison = api.carbonComparison(metricRow, metricMaterials[2]);
assert.equal(invalidAreaComparison.reduction, null);
assert.ok(!api.carbonComparisonChart(invalidAreaComparison, "low", { extent: 0, signed: false }).includes("NaN"));
api.state.functionalUnitArea = 1;

api.state.materials = api.state.materials.filter((material) => !edgeMaterials.includes(material));
const settingsBeforeMetrics = storage.get("facade-co2-conversion-settings");
const savedAlternative = { ...metricMaterials[2], thickness: 0.8, conversionInputs: {}, reinforcedConcreteInputs: {} };
api.saveConversionSettings(savedAlternative);
const savedMetricSettings = storage.get("facade-co2-conversion-settings");
closeQuantity(api.carbonComparison(metricRow, metricMaterials[2]).alternative, 5, "Ignore old saved alternative thickness in the preview");
api.state.carbonAlertRowId = metricRow.id;
api.useCarbonAlternative(api.state.materials.indexOf(metricMaterials[2]));
closeQuantity(api.rowDerived(metricRow).gwpA1A3, 5, "Applying an alternative must match the default-thickness preview");
assert.equal(storage.get("facade-co2-conversion-settings"), savedMetricSettings, "Do not overwrite saved conversion preferences");
api.handleRowFieldChange({ dataset: { row: String(metricRow.id), field: "material" },
  value: String(api.state.materials.indexOf(metricMaterials[2])) });
closeQuantity(api.rowDerived(metricRow).gwpA1A3, 400, "Ordinary dropdown selection still restores the user's saved thickness");
if (settingsBeforeMetrics === undefined) storage.delete("facade-co2-conversion-settings");
else storage.set("facade-co2-conversion-settings", settingsBeforeMetrics);
console.log("PASS: numeric kgCO2e/m2 reductions across declared units, current reference/default alternatives, shared-scale signed bars, zero/missing data, area invariance and preview/replacement parity with saved preferences.");

for (const [layer,category,rank,expected] of [
  ["Transparent","Glazing","High",false], ["Transparent","Glazing","Very high",true],
  ["Transparent","Window frame","High",true], ["Opaque","Exterior finish","High",true],
  ["Opaque","Exterior finish","Medium",false],
]) assert.equal(api.needsCarbonAlert({layer,category,rank}),expected);
const aluminiumSheet = scoredMaterial("O_EF_10");
const sheetAlternative = api.carbonAlternatives(aluminiumSheet)[0].material;
assert.equal(sheetAlternative.materialId, "O_EF_09", "Prefer High recycled aluminium sheet over a less similar Medium composite");
assert.ok(api.carbonAlertContent(aluminiumSheet).includes("carbonScoreHigh"));
const bioMaterial = { ...priceBase, material:"Biogenic test", materialId:"TEST_BIO", unit:"m3",
  defaultThickness:0.1, biogenicCarbon:-200, gwpPerDeclaredUnit:100 };
api.state.materials.push(bioMaterial);
const bioRow = { ...bioMaterial, quantity:null, thickness:0.2, conversionInputs:{} };
api.state.functionalUnitArea = 3;
closeQuantity(api.rowDerived(bioRow).biogenicCarbon / 3,-40);
closeQuantity(api.rowDerived(bioRow).gwpA1A3 / 3,20, "Biogenic carbon must not be added to fossil GWP");
bioRow.thickness = 0.4;
closeQuantity(api.rowDerived(bioRow).biogenicCarbon / 3,-80);
const bioShading = { ...bioMaterial, layer:"Shading", category:"Shading", material:"Bio shading", unit:"m2",
  defaultThickness:0.02, biogenicCarbon:-10 };
api.state.materials.push(bioShading);
closeQuantity(api.rowDerived({...bioShading,thickness:0.04,holesPercent:25}).biogenicCarbon / 3,-15,
  "Biogenic quantity uses the same thickness and perforation scaling as fossil GWP");
bioShading.biogenicCarbon = null;
assert.equal(api.rowDerived({...bioShading,holesPercent:0}).biogenicCarbon,null);
console.log("PASS: glazing-only Very high alerts, material-family preference, partial price identification and separately converted biogenic carbon.");

const combinedGlass = { ...bioMaterial, layer:"Transparent", category:"Glazing", material:"Combined glass",
  materialId:"TEST_COMBINED_GLASS", unit:"m2", gwpPerDeclaredUnit:100, biogenicCarbon:5 };
bioShading.biogenicCarbon = -10;
api.state.materials.push(combinedGlass);
api.state.rows = [
  {...bioRow,thickness:0.2},
  {...combinedGlass,quantity:null},
  {...bioShading,quantity:null,thickness:0.04,holesPercent:25},
];
api.state.facadeShares = {Opaque:60,Transparent:40,Shading:25};
api.state.shading = {type:"continuous"};
api.state.functionalUnitArea = 3;
api.state.totalFacadeArea = 20;
api.state.functionalUnitError = null;
api.state.facadeShareError = null;
const combinedResult = () => api.combinedProjectGwp(api.grandTotals().derivedRows);
closeQuantity(combinedResult(),1275,"Signed fossil/biogenic sums must use the existing quantity, thickness, perforation and façade-area weighting");
closeQuantity(api.grandTotals().project.a1a3,1790,"Fossil totals remain unchanged");
closeQuantity(api.biogenicProjectGwp(api.grandTotals().derivedRows),-515,
  "Biogenic project carbon is -40×12 + 5×8 - 15×5, independently of fossil GWP");
assert.ok(api.biogenicModalContent().includes("-25.75 kgCO₂e/m²"));
api.state.functionalUnitArea = 10;
closeQuantity(combinedResult(),1275,"Combined project GWP is invariant to functional area");
api.state.totalFacadeArea = 40;
closeQuantity(combinedResult(),2550,"Combined project GWP scales with project area");
api.state.totalFacadeArea = 20;
api.state.shading = {type:"slats",depthMode:"real",orientation:"horizontal",depth:0.4,spacing:0.2,angle:0};
closeQuantity(combinedResult(),6000,"Slats must not receive the continuous shading share a second time");
combinedGlass.biogenicCarbon = null;
assert.equal(combinedResult(),null,"An unknown biogenic factor must not be silently counted as zero");
assert.equal(api.biogenicProjectGwp(api.grandTotals().derivedRows),null);
combinedGlass.biogenicCarbon = 0;
assert.ok(Number.isFinite(combinedResult()),"A declared zero is valid");
combinedGlass.gwpPerDeclaredUnit = null;
assert.equal(combinedResult(),null,"Unknown fossil factors also prevent a combined total");
closeQuantity(api.biogenicProjectGwp(api.grandTotals().derivedRows),-1080,
  "A missing fossil factor must not hide a calculable biogenic total");
api.state.facadeShares = {Opaque:100,Transparent:0,Shading:0};
api.state.shading = {type:"continuous"};
closeQuantity(combinedResult(),-400,"Zero-area missing factors do not block a valid negative result");
const airGap = originalMaterials.find((material)=>material.thermalRole==="ventilated-air-gap");
api.state.rows.push({...airGap,quantity:null});
closeQuantity(combinedResult(),-400,"The application's material-free air gap has no biogenic emissions");
api.state.rows[0].thickness = 0.4;
closeQuantity(combinedResult(),-800,"Thickness edits update the combined total");
api.state.functionalUnitArea = 0;
assert.equal(combinedResult(),null);
api.state.functionalUnitArea = 1;
api.state.facadeShares.Opaque = 70;
assert.equal(combinedResult(),null,"Invalid shares must not yield a combined result");
console.log("PASS: signed fossil+biogenic project totals, negative/zero/missing factors, area invariance, live thickness, single slat weighting and material-free air gaps.");

combinedGlass.gwpPerDeclaredUnit = 100;
api.state.rows = [
  {...bioRow,thickness:0.2}, {...combinedGlass,quantity:null},
  {...bioShading,quantity:null,thickness:0.04,holesPercent:25},
];
api.state.facadeShares = {Opaque:60,Transparent:40,Shading:25};
api.state.functionalUnitArea = 3;
const contributions = () => api.rowGwpContributions(api.grandTotals().derivedRows);
assert.deepEqual(Array.from(api.topGwpContributors([5, 40, null, 25, 30, 0, -2]), ([i,rank]) => [i,rank]), [[1,1],[4,2],[3,3]]);
assert.deepEqual(Array.from(api.topGwpContributors([null, 0, -5])), []);
assert.deepEqual(Array.from(api.topGwpContributors([20, 20, 10, 5]), ([i,rank]) => [i,rank]), [[0,1],[1,2],[2,3]]);
const initialGwpPercentages = contributions();
[12,40,37.5].forEach((value,index)=>closeQuantity(initialGwpPercentages[index],value/89.5*100));
closeQuantity(initialGwpPercentages.reduce((sum,value)=>sum+value,0),100);
api.state.functionalUnitArea = 10;
api.state.totalFacadeArea = 100;
contributions().forEach((value,index)=>closeQuantity(value,initialGwpPercentages[index],"Percentages do not depend on functional or project area"));
api.state.rows[0].thickness = 0.4;
closeQuantity(contributions()[0],24/101.5*100,"Thickness updates each layer's relative contribution");
api.state.shading = {type:"slats",depthMode:"real",orientation:"horizontal",depth:0.4,spacing:0.2,angle:0};
const slatShares = contributions();
api.state.facadeShares.Shading = 80;
contributions().forEach((value,index)=>closeQuantity(value,slatShares[index],"Slat contributions must not be weighted a second time"));
combinedGlass.gwpPerDeclaredUnit = null;
assert.ok(contributions().every(value=>value===null),"Missing active fossil factors prevent misleading percentages");
api.state.facadeShares = {Opaque:100,Transparent:0,Shading:0};
api.state.shading = {type:"continuous"};
assert.deepEqual(Array.from(contributions()),[100,0,0],"Missing zero-area components do not block percentages");
api.state.rows.push({material:"",layer:"Opaque"});
assert.deepEqual(Array.from(contributions()),[100,0,0,null],"Unselected rows have no contribution");
api.state.rows = [{...bioRow,thickness:0.2},{...airGap,quantity:null}];
bioMaterial.gwpPerDeclaredUnit = 0;
assert.ok(contributions().every(value=>value===null),"A zero total has no defined percentage");
bioMaterial.gwpPerDeclaredUnit = -100;
assert.deepEqual(Array.from(contributions()),[100,0],"Negative net totals retain signed arithmetic");
combinedGlass.gwpPerDeclaredUnit = 100;
api.state.rows = [{...bioRow,thickness:0.2},{...combinedGlass,quantity:null}];
api.state.facadeShares = {Opaque:50,Transparent:50,Shading:0};
assert.deepEqual(Array.from(contributions()),[-25,125],"Negative layer contributions retain their sign relative to a positive total");
api.state.functionalUnitArea = 0;
assert.ok(contributions().every(value=>value===null),"Invalid input must not produce percentages");
console.log("PASS: per-layer fossil GWP percentages, area/thickness/perforation/slat weighting, live relative changes, missing/zero/negative totals and blank rows.");

require("node:test")("material changes survive reload without replacing untouched published fields", () => {
  const key = "facade-co2-material-changes";
  storage.delete(key);
  const published = [
    {materialId:"TEST1",material:"Published",country:"Spain",gwpPerDeclaredUnit:10},
    {materialId:"TEST2",material:"To remove"},
  ];
  api.state.materials = api.loadLocalMaterials(published);
  const personal = {material:"My material"};
  assert.equal(api.storeLocalMaterial(-1,personal),true);
  assert.equal(api.storeLocalMaterial(0,{...published[0],materialId:"EDITED",gwpPerDeclaredUnit:8}),true);
  assert.equal(api.storeLocalMaterial(1,null),true);
  const newRelease = [{...published[0],country:"Portugal"},published[1],{materialId:"TEST3",material:"New release"}];
  api.state.materials = api.loadLocalMaterials(newRelease);
  assert.deepEqual(JSON.parse(JSON.stringify(api.state.materials)),[
    {...newRelease[0],materialId:"EDITED",gwpPerDeclaredUnit:8},newRelease[2],personal,
  ]);
  assert.equal(api.storeLocalMaterial(2,{...personal,material:"My edited material"}),true);
  api.state.materials = api.loadLocalMaterials(newRelease);
  assert.equal(api.state.materials[2].material,"My edited material");
  assert.equal(api.storeLocalMaterial(2,null),true);
  api.state.materials = api.loadLocalMaterials(newRelease);
  assert.deepEqual(Array.from(api.state.materials,(material)=>material.materialId),["EDITED","TEST3"]);
  const before = JSON.stringify(api.state.materials);
  const setItem = context.localStorage.setItem;
  context.localStorage.setItem = () => { throw new Error("Quota exceeded"); };
  try {
    assert.throws(() => api.storeLocalMaterial(-1,personal),/dbLocalSaveError: Quota exceeded/);
    assert.equal(JSON.stringify(api.state.materials),before);
  } finally {
    context.localStorage.setItem = setItem;
  }
});

require("node:test")("calculator draft restores layers and dimensions and clears only on confirmed reset", () => {
  const key = "facade-co2-calculator-draft";
  const materialKey = "facade-co2-material-changes";
  const catalogueKey = "facade-co2-catalogue";
  const draftRows = [
    { ...api.newRow(),layer:"Opaque",category:"Insulation",materialType:"Fiber",material:"Example insulation",country:"Spain",
      quantity:0.22,thickness:0.11,conversionInputs:{1:{thickness:0.11}} },
    { ...api.newRow(),layer:"Shading",category:"Shading",holesPercent:20 },
  ];
  Object.assign(api.state, {
    rows:draftRows, functionalUnitArea:2, totalFacadeArea:26, facadeShares:{Opaque:100,Transparent:0,Shading:45},
    shading:{type:"continuous",depthMode:"real",orientation:"horizontal",depth:0.3,spacing:1.5},
    solutionTitle:"Local draft",solutionCatalogueId:null,
  });
  api.saveCalculatorDraft();
  const before = storage.get(key);
  const reloaded = {window:context.window,localStorage:context.localStorage,alert:context.alert};
  vm.runInNewContext(source.replace("\n  init();", "\n  restoreCalculatorDraft();\n  window.restoredDraft = calculatorDraft();"),reloaded);
  const restored = JSON.parse(JSON.stringify(reloaded.window.restoredDraft));
  const saved = JSON.parse(before);
  assert.deepEqual(restored.rows.map(({id,...row}) => row),saved.rows.map(({id,...row}) => row));
  assert.deepEqual({...restored,rows:[]},{...saved,rows:[]});
  const materialsBefore = storage.get(materialKey);
  const catalogueBefore = storage.get(catalogueKey);
  confirmReset = false;
  assert.equal(api.resetSolution(),false);
  assert.equal(storage.get(key),before);
  confirmReset = true;
  assert.equal(api.resetSolution(),true);
  api.saveCalculatorDraft();
  assert.equal(storage.has(key),false);
  assert.equal(storage.get(materialKey),materialsBefore);
  assert.equal(storage.get(catalogueKey),catalogueBefore);
});
