const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const storage = new Map();
const inputs = new Map([
  ["#cat-title-input", { value: "Weighted facade" }],
  ["#cat-desc-input", { value: "Snapshot test" }],
  ["#cat-image-input", { files: [] }],
]);
let allowReplacement = true;
const alerts = [];
const context = {
  window: { i18n: { t: (key) => key === "catalogueFullViewConversion" ? "{area} ÷ {unit} = {factor}" : key, getLang: () => "en" } },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
  document: { querySelector: (selector) => inputs.get(selector) || null },
  confirm: () => allowReplacement,
  alert: (message) => alerts.push(message),
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, "calc.js"), "utf8"), context);
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
vm.runInContext(source.replace("\n  init();", `
  render = () => {};
  window.testApi = {
    state, grandTotals, rowDerived, catalogueMetrics, catalogueAreaSettings, catalogueFamily, CATALOGUE_FAMILIES,
    onSubmit, onChange, mergeBundledCatalogue, saveCatalogue, validateCatalogue, loadCatalogueSolution, renameCatalogue,
    deleteCatalogue, restoreCatalogue, refreshCatalogueThumbnail, catalogueThumbnail, catalogueThumbnailNote, renderCatalogueGrid,
    mergeImportedCatalogue, portableCatalogue, downloadCatalogue,
    createCatalogueFolder, moveCatalogueToFolder, catalogueFolderNames, onCatalogueFolderDrop, updateCatalogueFolder,
  };`), context);
const api = context.window.testApi;
const clone = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
const materials = [
  { layer: "Opaque", category: "Load bearing", materialType: "Concrete", material: "Wall", country: "Spain", unit: "m3", gwpPerDeclaredUnit: 100 },
  { layer: "Transparent", category: "Glazing", materialType: "Glass", material: "Window", country: "Spain", unit: "unit", gwpPerDeclaredUnit: 10 },
  { layer: "Shading", category: "Shading", materialType: "Metal", material: "Screen", country: "Spain", unit: "kg", gwpPerDeclaredUnit: 5 },
  { layer: "Transparent", category: "Window frame", materialType: "Metal", material: "Frame", country: "Spain", unit: "unit", gwpPerDeclaredUnit: 10 },
  { layer: "Shading", category: "Substructure", materialType: "Metal", material: "Shading support", country: "Spain", unit: "kg", gwpPerDeclaredUnit: 5 },
];
api.state.materials = materials;
api.state.functionalUnitArea = 2;
api.state.totalFacadeArea = 200;
api.state.facadeShares = { Opaque: 60, Transparent: 40, Shading: 20 };
api.state.rows = materials.map((material, index) => ({
  ...material, id: index + 1, quantity: [0.2, 1, 2, 0, 0][index],
  conversionInputs: {}, reinforcedConcreteInputs: {},
  distance: 1000, transportMode: "legacy",
}));
api.onSubmit({ target: { id: "catalogue-form" }, preventDefault() {} });
const item = api.state.catalogue[0];
assert.equal(item.title, "Weighted facade");
assert.equal(item.rows.length, 5);
assert.equal(api.state.solutionTitle,item.title);
assert.equal(api.state.solutionCatalogueId,item.id);
api.onChange({target:{dataset:{catTitle:String(item.id)},value:"Renamed personal solution",defaultValue:item.title}});
assert.equal(api.state.solutionTitle,"Renamed personal solution");
assert.equal(JSON.parse(storage.get("facade-co2-catalogue"))[0].title,"Renamed personal solution");
assert.equal(api.renameCatalogue(item.id,"  "),false,"Blank renames must be explicitly rejected");
assert.equal(alerts.at(-1),"solutionTitleRequired");
api.renameCatalogue(item.id,"Weighted facade");
assert.notEqual(item.rows, api.state.rows);
assert.notEqual(item.facadeShares, api.state.facadeShares);
const expected = api.grandTotals().project.total / api.state.totalFacadeArea;
close(expected, 9);
close(api.catalogueMetrics(item).intensity, expected);
assert.notEqual(expected, api.grandTotals().a1a3 / api.state.functionalUnitArea);
assert.equal(api.catalogueMetrics(item).error, null);
assert.equal(api.grandTotals().project.a4, 0);

api.state.rows[0].quantity = 500;
api.state.facadeShares.Opaque = 1;
assert.equal(item.rows[0].quantity, 0.2);
assert.equal(item.facadeShares.Opaque, 60);
close(api.catalogueMetrics(item).intensity, 9);
const autoCatalogue = clone(item);
materials[1].unit = "m2";
autoCatalogue.rows[1].quantity = null;
close(api.catalogueMetrics(autoCatalogue).intensity, 11);
const savedFunctionalArea = api.state.functionalUnitArea;
api.state.functionalUnitArea = 10;
close(api.catalogueMetrics(autoCatalogue).intensity, 11, "Catalogue automatic defaults must use saved area, not calculator area");
api.state.functionalUnitArea = savedFunctionalArea;
materials[1].unit = "unit";
const automaticHelperCatalogue = clone(item);
automaticHelperCatalogue.rows[0].quantity = null;
automaticHelperCatalogue.rows[0].conversionInputs = { 1: { thickness: 0.3 } };
materials[0].conversionNumbers = [1];
close(api.catalogueMetrics(automaticHelperCatalogue).intensity, 21);
delete materials[0].conversionNumbers;

const scaled = clone(item);
scaled.functionalUnitArea *= 5;
scaled.rows.forEach((row) => { row.quantity *= 5; });
close(api.catalogueMetrics(scaled).intensity, 9);
scaled.totalFacadeArea *= 3;
close(api.catalogueMetrics(scaled).intensity, 9);
scaled.facadeShares = { Opaque: 100, Transparent: 0, Shading: 0 };
close(api.catalogueMetrics(scaled).intensity, 10);
materials[0].gwpPerDeclaredUnit = 200;
close(api.catalogueMetrics(item).intensity, 15);
materials[0].gwpPerDeclaredUnit = 100;
const override = clone(item);
override.rows[0].gwpPerDeclaredUnitOverride = 50;
close(api.catalogueMetrics(override).intensity, 6);
const zero = clone(item);
zero.rows.forEach((row) => { row.quantity = 0; });
assert.equal(api.catalogueMetrics(zero).intensity, 0);
assert.equal(api.catalogueMetrics(zero).error, null);
const originalFactor = materials[0].gwpPerDeclaredUnit;
materials[0].gwpPerDeclaredUnit = null;
assert.equal(api.catalogueMetrics(item).intensity, null);
assert.equal(api.catalogueMetrics(item).error, "catalogueInputsMissing");
materials[0].gwpPerDeclaredUnit = originalFactor;

for (const mutate of [
  (entry) => { entry.rows[0].quantity = null; },
  (entry) => { entry.rows[0].quantity = Infinity; },
  (entry) => { entry.rows[0].quantity = -1; },
  (entry) => { entry.rows[0].material = "Missing"; },
]) {
  const incomplete = clone(item);
  mutate(incomplete);
  assert.equal(api.catalogueMetrics(incomplete).intensity, null);
  assert.equal(api.catalogueMetrics(incomplete).error, "catalogueInputsMissing");
}
for (const mutate of [
  (entry) => { entry.facadeShares.Opaque = 70; },
  (entry) => { entry.facadeShares.Shading = -1; },
  (entry) => { entry.facadeShares = {}; },
  (entry) => { entry.functionalUnitArea = 0; },
  (entry) => { entry.totalFacadeArea = 0; },
  (entry) => { entry.totalFacadeArea = -1; },
  (entry) => { entry.totalFacadeArea = "unknown"; },
]) {
  const incomplete = clone(item);
  mutate(incomplete);
  assert.equal(api.catalogueMetrics(incomplete).intensity, null);
  assert.equal(api.catalogueMetrics(incomplete).error, "catalogueAreasMissing");
}
const automaticAreas = {
  id: 200, title: "Manual mixed solution", rows: clone(item.rows),
  functionalUnitArea: null, totalFacadeArea: null, facadeShares: null,
};
const automaticSnapshot = JSON.stringify(automaticAreas);
assert.deepEqual(clone(api.catalogueAreaSettings(automaticAreas)), {
  functionalUnitArea: 1, totalFacadeArea: 1,
  facadeShares: { Opaque: 50, Transparent: 50, Shading: 100 }, automaticShares: true,
  shading: { type: "continuous", depth: null, spacing: null },
});
close(api.catalogueMetrics(automaticAreas).intensity, 25);
const automaticOpaque = { ...automaticAreas, title: "Opaque", rows: [clone(item.rows[0])] };
const automaticTransparent = { ...automaticAreas, title: "Curtain wall", rows: [clone(item.rows[1])] };
const automaticShading = { ...automaticTransparent, title: "Curtain wall with shading", rows: [clone(item.rows[1]), clone(item.rows[2])] };
assert.deepEqual(clone(api.catalogueAreaSettings(automaticOpaque).facadeShares), { Opaque: 100, Transparent: 0, Shading: 0 });
assert.deepEqual(clone(api.catalogueAreaSettings(automaticTransparent).facadeShares), { Opaque: 0, Transparent: 100, Shading: 0 });
assert.deepEqual(clone(api.catalogueAreaSettings(automaticShading).facadeShares), { Opaque: 0, Transparent: 100, Shading: 100 });
close(api.catalogueMetrics(automaticOpaque).intensity, 20);
close(api.catalogueMetrics(automaticTransparent).intensity, 10);
close(api.catalogueMetrics(automaticShading).intensity, 20);
const missingSharesOnly = { ...clone(item), facadeShares: null };
close(api.catalogueMetrics(missingSharesOnly).intensity, 12.5);
const missingTotalOnly = { ...clone(item), totalFacadeArea: null };
close(api.catalogueMetrics(missingTotalOnly).intensity, 9);
assert.equal(api.catalogueAreaSettings(missingTotalOnly).totalFacadeArea, item.functionalUnitArea);
const squareGlass = { ...materials[1], material: "Fixed square metre glass", unit: "m2", defaultThickness: 0.03 };
materials.push(squareGlass);
const automaticQuantityAndAreas = { ...automaticTransparent, rows: [{ ...squareGlass, quantity: null }], functionalUnitArea: 3 };
close(api.catalogueMetrics(automaticQuantityAndAreas).intensity, 10);
assert.equal(JSON.stringify(automaticAreas), automaticSnapshot, "Derived areas must not change stored catalogue data");
assert.equal(api.catalogueMetrics({ ...automaticAreas, rows: [{ layer: "Shading" }] }).error, "catalogueInputsMissing");
const shadingOnly = { ...automaticAreas, title: "Shading only", rows: [clone(item.rows[2])] };
close(api.catalogueMetrics(shadingOnly).intensity, 10);
const opaqueOnlySaved = { ...clone(item), rows: [clone(item.rows[0])] };
close(api.catalogueMetrics(opaqueOnlySaved).intensity, 10);
assert.deepEqual(clone(api.catalogueAreaSettings(opaqueOnlySaved).facadeShares), { Opaque: 100, Transparent: 0, Shading: 0 });
const legacy = { id: 100, title: "Existing user facade", gwpTotal: 10, gwpA1A3: 8, gwpA4: 2 };
assert.equal(api.catalogueMetrics(legacy).error, "catalogueLegacy");
assert.equal(api.catalogueMetrics({ ...item, rows: [] }).error, "catalogueNoLayers");
const bundle = JSON.parse(fs.readFileSync(path.join(root, "data", "catalogue.json"), "utf8"));
assert.equal(bundle.length, 26);
const bundledMaterials = JSON.parse(fs.readFileSync(path.join(root,"data","materials.json"),"utf8")).materials;
for (const entry of bundle) for (const row of entry.rows) {
  assert.ok(bundledMaterials.some((material) =>
    ["layer","category","materialType","material","country"].every((key) => material[key] === row[key])),
    `${entry.title}: ${row.material} must match the active material database`);
}
assert.equal(bundle[0].rows[0].quantity, null);
assert.equal(api.catalogueMetrics(bundle[0]).intensity, null);
assert.equal(api.catalogueMetrics(bundle[1]).error, "catalogueInputsMissing");
assert.deepEqual(clone(api.CATALOGUE_FAMILIES.map(([key]) => bundle.filter((entry) => api.catalogueFamily(entry) === key).length)), [4, 8, 6, 8]);
assert.ok(bundle.every((entry) => api.catalogueFamily(entry)), "All Excel presets must be reachable in a family");
assert.equal(api.catalogueFamily({ title: "Other imported preset", rows: [] }), "");

api.state.catalogue = [legacy];
api.validateCatalogue(bundle);
api.validateCatalogue([legacy]);
for (const invalid of [null, {}, [null], [{ id: 1, title: "Bad rows", rows: [null] }], [legacy, legacy]]) {
  assert.throws(() => api.validateCatalogue(invalid), /catalogueInvalid/);
}
api.mergeBundledCatalogue(clone(bundle));
assert.equal(api.state.catalogue.length, bundle.length + 1);
assert.equal(api.state.catalogue[0], legacy);
api.state.catalogue[1].imageUrl = "test.png";
api.state.catalogue[1].locked = false;
const originalFamily = api.catalogueFamily(api.state.catalogue[1]);
assert.equal(api.renameCatalogue(api.state.catalogue[1].id,"My renamed preset"),false);
assert.equal(api.deleteCatalogue(api.state.catalogue[1].id),false);
assert.equal(api.catalogueFamily(api.state.catalogue[1]),originalFamily);
api.mergeBundledCatalogue(clone(bundle));
assert.equal(api.state.catalogue.length, bundle.length + 1);
assert.equal(api.state.catalogue[1].imageUrl, bundle[0].imageUrl);
assert.equal(api.state.catalogue[1].locked, true, "Existing unlocked presets become permanently locked");
const revised = clone(bundle);
revised[0].sourceVersion = "updated";
revised[0].rows[0].quantity = 2;
api.mergeBundledCatalogue(revised);
assert.equal(api.state.catalogue[1].rows[0].quantity, 2);
assert.equal(api.state.catalogue[1].imageUrl, bundle[0].imageUrl);
assert.equal(api.state.catalogue[1].locked, true);
assert.equal(api.state.catalogue[1].title,bundle[0].title,"Presets retain their original names");
api.state.catalogue = api.state.catalogue.filter((entry) => entry.id !== bundle[1].id);
api.saveCatalogue();
api.mergeBundledCatalogue(revised);
assert.equal(api.state.catalogue.length, bundle.length + 1, "Previously deleted presets must be restored");
assert.equal(api.state.catalogue[0], legacy);
assert.equal(JSON.parse(storage.get("facade-co2-catalogue")).length, bundle.length + 1);
api.state.catalogue.push({ id: -1, title: "Superseded Excel entry", source: "excel" });
api.mergeBundledCatalogue(revised);
assert.ok(!api.state.catalogue.some((entry) => entry.id === -1), "Obsolete Excel entries must be removed");
assert.equal(api.state.catalogue[0], legacy);
const recoverable = { ...clone(item), id: 987654, folder: "Recovery folder" };
api.state.catalogue.push(recoverable);
const recoverySnapshot = JSON.stringify(recoverable);
assert.equal(api.deleteCatalogue(recoverable.id), true);
assert.ok(!api.state.catalogue.some((entry) => entry.id === recoverable.id));
assert.ok(JSON.parse(storage.get("facade-co2-catalogue")).some((entry) =>
  entry.id === recoverable.id && Number.isFinite(entry.deletedAt)));
api.saveCatalogue();
assert.equal(api.state.catalogueTrash.length, 1, "Other saves must retain the recycle bin");
assert.equal(api.restoreCatalogue(recoverable.id), true);
assert.equal(JSON.stringify(api.state.catalogue.find((entry) => entry.id === recoverable.id)), recoverySnapshot);
assert.equal(api.state.catalogueTrash.length, 0);
assert.equal(api.deleteCatalogue(recoverable.id), true);
const deletedAt = api.state.catalogueTrash[0].deletedAt;
const RealDate = Date;
context.Date = class extends RealDate { static now() { return deletedAt + 10 * 86400000 - 1; } };
assert.equal(api.restoreCatalogue(recoverable.id), true, "Recovery is available just before 10 days");
assert.equal(api.deleteCatalogue(recoverable.id), true);
const secondDeletedAt = api.state.catalogueTrash[0].deletedAt;
context.Date = class extends RealDate { static now() { return secondDeletedAt + 10 * 86400000; } };
assert.equal(api.restoreCatalogue(recoverable.id), false, "Recovery expires at exactly 10 days");
api.saveCatalogue();
assert.equal(api.state.catalogueTrash.length, 0);
assert.ok(!JSON.parse(storage.get("facade-co2-catalogue")).some((entry) => entry.id === recoverable.id));
context.Date = RealDate;
console.log("PASS: catalogue calculations, protected presets, persistent recovery and exact 10-day expiry.");
api.state.nextRowId = 1000;
const solution = clone(item);
solution.rows[0].conversionInputs = { 1: { thickness: 0.1 } };
const sourceSnapshot = JSON.stringify(solution);
api.state.functionalUnitError = "functionalUnitInvalid";
assert.equal(api.loadCatalogueSolution(solution), true);
assert.equal(api.state.functionalUnitError, "");
assert.equal(api.state.activeTab, "calculator");
assert.equal(api.state.calculatorNotice, "");
assert.equal(api.state.functionalUnitArea, solution.functionalUnitArea);
assert.equal(api.state.totalFacadeArea, solution.totalFacadeArea);
assert.deepEqual(clone(api.state.facadeShares), solution.facadeShares);
assert.deepEqual(clone(api.state.rows.map((row) => row.material)), solution.rows.map((row) => row.material));
assert.ok(api.state.rows.every((row) => row.id >= 1000));
assert.equal(new Set(api.state.rows.map((row) => row.id)).size, solution.rows.length);
close(api.grandTotals().project.total / api.state.totalFacadeArea, api.catalogueMetrics(solution).intensity);
api.state.rows[0].conversionInputs[1].thickness = 0.9;
api.state.facadeShares.Opaque = 25;
assert.equal(JSON.stringify(solution), sourceSnapshot, "Calculator edits must not mutate catalogue composition or settings");
allowReplacement = false;
const beforeCancel = JSON.stringify(api.state);
assert.equal(api.loadCatalogueSolution(solution), false);
assert.equal(JSON.stringify(api.state), beforeCancel, "Cancelled replacement must leave all calculator state untouched");
allowReplacement = true;
assert.equal(api.loadCatalogueSolution(legacy), false);
assert.equal(alerts.at(-1), "catalogueCannotLoad");
assert.equal(JSON.stringify(api.state), beforeCancel);
assert.ok(bundle.every((entry) => entry.rows.every((row) => row.material)), "All preset layers now have named materials");
const partial = clone(bundle.find((entry) => entry.rows.some((row) => row.material === "Plywood shading")));
partial.rows.find((row) => row.layer === "Shading").material = "";
assert.equal(api.loadCatalogueSolution(partial), true);
assert.equal(api.state.activeTab, "calculator");
assert.equal(api.state.rows.length, partial.rows.length);
assert.ok(api.state.rows.every((row) => row.quantity === null), "Do not invent missing quantities");
assert.ok(api.state.rows.some((row) => row.material === ""), "Unspecified materials must remain editable blank layers");
assert.equal(api.state.totalFacadeArea, partial.functionalUnitArea, "Missing total area starts with the functional reference area");
assert.equal(api.state.calculatorNotice, "catalogueLoadedIncomplete");
assert.equal(api.state.functionalUnitArea, partial.functionalUnitArea);
console.log("PASS: catalogue-to-calculator layer order, quantities, area settings, unique IDs, deep-copy isolation, matching GWP, cancellation and explicit incomplete/legacy handling.");
for (const entry of [automaticAreas, automaticOpaque, automaticTransparent, automaticShading, missingSharesOnly, missingTotalOnly, automaticQuantityAndAreas, shadingOnly, opaqueOnlySaved]) {
  api.state.functionalUnitArea = 10;
  api.state.totalFacadeArea = 1000;
  api.state.facadeShares = { Opaque: 70, Transparent: 30, Shading: 5 };
  const snapshot = JSON.stringify(entry);
  assert.equal(api.loadCatalogueSolution(entry), true);
  assert.equal(api.state.calculatorNotice, "", "Missing areas alone must not produce an incomplete-data warning");
  close(api.grandTotals().project.total / api.state.totalFacadeArea, api.catalogueMetrics(entry).intensity);
  assert.deepEqual(clone(api.state.facadeShares), clone(api.catalogueAreaSettings(entry).facadeShares));
  assert.equal(JSON.stringify(entry), snapshot, "Loading must not mutate stored/defaulted settings");
}
assert.equal(JSON.stringify(automaticAreas), automaticSnapshot);
console.log("PASS: four preset families, automatic opaque/transparent/mixed/shading shares, optional reference areas, preserved saved values, no missing-area notice and exact catalogue/calculator GWP parity.");
const fixedSquareEntry = {
  ...automaticQuantityAndAreas, rows: [{ ...squareGlass, quantity: 200, thickness: 9, conversionInputs: { 8: { depth: 5 } } }],
};
const fixedSquareSnapshot = JSON.stringify(fixedSquareEntry);
close(api.catalogueMetrics(fixedSquareEntry).intensity, 10);
api.loadCatalogueSolution(fixedSquareEntry);
close(api.grandTotals().project.total / api.state.totalFacadeArea, 10);
assert.equal(JSON.stringify(fixedSquareEntry), fixedSquareSnapshot);
console.log("PASS: fixed m² area quantities preserve catalogue/calculator parity despite old manual quantities or conversion settings.");

const slatPanel = { layer: "Shading", category: "Shading", materialType: "Metal", material: "Slat panel",
  country: "Spain", unit: "m2", defaultThickness: 0.01, gwpPerDeclaredUnit: 40 };
const slatSupport = { ...slatPanel, category: "Substructure light shading", material: "Slat support", gwpPerDeclaredUnit: 0 };
api.state.materials.push(slatPanel, slatSupport);
api.state.rows = [{ ...materials[0], id: 1000, quantity: 0.2 },
  { ...slatPanel, id: 1001, quantity: 999 }, { ...slatSupport, id: 1002 }];
api.state.functionalUnitArea = 2;
api.state.totalFacadeArea = 200;
api.state.facadeShares = { Opaque: 100, Transparent: 0, Shading: 50 };
api.state.shading = { type: "slats", depth: 0.3, spacing: 1.2, orientation: "vertical" };
api.onSubmit({ target: { id: "catalogue-form" }, preventDefault() {} });
const slatSolution = api.state.catalogue.at(-1);
assert.notEqual(slatSolution.shading, api.state.shading);
assert.deepEqual(clone(slatSolution.shading), { type: "slats", depth: 0.3, spacing: 1.2, orientation: "vertical" });
close(api.catalogueMetrics(slatSolution).intensity, 20);
for (const percentage of [0, 50, 100]) {
  api.state.facadeShares.Shading = percentage;
  close(api.grandTotals().project.total / 200, 20, "Slats must not depend on the continuous shading percentage");
  const saved = { ...slatSolution, facadeShares: { ...slatSolution.facadeShares, Shading: percentage } };
  close(api.catalogueMetrics(saved).intensity, 20, "Saved slats must also ignore the continuous shading percentage");
}
api.state.shading.orientation = "horizontal";
close(api.grandTotals().project.total / 200, 20, "Orientation changes geometry, not carbon quantities");
api.state.shading = { type: "continuous", depth: 10, spacing: 1 };
close(api.catalogueMetrics(slatSolution).intensity, 20, "Catalogue must use its own shading settings, not the active solution");
assert.equal(api.loadCatalogueSolution(slatSolution), true);
assert.notEqual(api.state.shading, slatSolution.shading);
assert.deepEqual(clone(api.state.shading), {...clone(slatSolution.shading),depthMode:"real"});
close(api.grandTotals().project.total / 200, 20);
api.state.rows.find((row) => row.layer === "Shading").holesPercent = 30;
inputs.get("#cat-title-input").value = "Perforated shading";
api.onSubmit({ target:{ id:"catalogue-form" }, preventDefault() {} });
const perforatedSolution = api.state.catalogue.at(-1);
close(api.catalogueMetrics(perforatedSolution).intensity,17);
api.state.rows.find((row) => row.layer === "Shading").holesPercent = 90;
close(api.catalogueMetrics(perforatedSolution).intensity,17,"Saved perforation is independent of active rows");
assert.equal(api.loadCatalogueSolution(perforatedSolution),true);
close(api.grandTotals().project.total/200,17);
for (const invalid of [-1,101,"30"]) {
  const entry = clone(perforatedSolution);
  entry.rows.find((row) => row.layer === "Shading").holesPercent = invalid;
  assert.throws(() => api.validateCatalogue([entry]),/catalogueInvalid/);
  const before = JSON.stringify(api.state);
  assert.equal(api.loadCatalogueSolution(entry),false);
  assert.equal(JSON.stringify(api.state),before);
}
const incompleteSlats = { ...slatSolution, shading: { type: "slats", depth: null, spacing: null } };
assert.equal(api.catalogueMetrics(incompleteSlats).error, "catalogueInputsMissing");
assert.throws(() => api.validateCatalogue([{ ...slatSolution, shading: { type: "slats", depth: 0.3, spacing: -1 } }]), /catalogueInvalid/);
assert.throws(() => api.validateCatalogue([{ ...slatSolution, shading: { type: "unexpected" } }]), /catalogueInvalid/);
assert.throws(() => api.validateCatalogue([{ ...slatSolution, shading: { ...slatSolution.shading, orientation: "diagonal" } }]), /catalogueInvalid/);
const beforeInvalidSlats = JSON.stringify(api.state);
assert.equal(api.loadCatalogueSolution({ ...slatSolution, shading: { type: "unexpected" } }), false);
assert.equal(JSON.stringify(api.state), beforeInvalidSlats);
assert.equal(api.loadCatalogueSolution(fixedSquareEntry), true);
assert.equal(api.state.shading.type, "continuous", "Legacy solutions default to continuous shading, without inheriting slat geometry");
console.log("PASS: catalogue saves and restores shared shading geometry, deep-copy isolation, exact single-weighted slat GWP, active-solution isolation, invalid imports and legacy defaults.");
const precast = bundledMaterials.find((material) => material.material === "Precast Concrete panel");
api.state.materials.push(precast);
const oldPrecast = { id:12345,title:"Legacy precast",rows:[{...precast,category:"Exterior finish",quantity:10}] };
assert.equal(api.loadCatalogueSolution(oldPrecast),true);
assert.equal(api.state.rows[0].category,"Main layer");
assert.equal(oldPrecast.rows[0].category,"Exterior finish","Loading must not mutate the saved snapshot");
assert.equal(api.catalogueMetrics(oldPrecast).error,null);
const combinedSettings = {type:"slats",orientation:"both",
  horizontal:{depth:0.3,spacing:1.2,angle:60},vertical:{depth:0.2,spacing:0.5,angle:0}};
const combinedSolution = {...slatSolution,shading:combinedSettings};
close(api.catalogueMetrics(combinedSolution).intensity,46);
assert.equal(api.loadCatalogueSolution(combinedSolution),true);
api.state.shading.vertical.angle = 45;
assert.equal(combinedSettings.vertical.angle,0,"Loading must deep-copy each direction");
inputs.get("#cat-title-input").value="Combined slats";
api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
const savedCombined=api.state.catalogue.at(-1);
const savedIntensity=api.catalogueMetrics(savedCombined).intensity;
api.state.shading.horizontal.depth=0.8;
close(api.catalogueMetrics(savedCombined).intensity,savedIntensity);
for (const angle of [91,-91,null,"30"]) {
  const invalid=clone(savedCombined);
  invalid.shading.horizontal.angle=angle;
  assert.throws(()=>api.validateCatalogue([invalid]),/catalogueInvalid/);
}
console.log("PASS: combined inclined systems retain independent values and exact GWP through catalogue save/load without nested-reference leaks.");
const realSolution={...combinedSolution,shading:{...clone(combinedSettings),depthMode:"real"}};
const realGwp=api.catalogueMetrics(realSolution).intensity;
for(const angle of [-90,0,90]) {
  realSolution.shading.horizontal.angle=angle;
  assert.doesNotThrow(()=>api.validateCatalogue([realSolution]));
  close(api.catalogueMetrics(realSolution).intensity,realGwp);
}
assert.equal(api.loadCatalogueSolution(combinedSolution),true);
close(api.catalogueMetrics({...combinedSolution,shading:api.state.shading}).intensity,api.catalogueMetrics(combinedSolution).intensity);
assert.equal(api.state.shading.depthMode,"real");
close(api.state.shading.horizontal.depth,0.6);
console.log("PASS: old projected widths migrate without changing saved GWP; real-width systems support both ±90° positions without changing material quantities.");
const thicknessSolution={...slatSolution,rows:clone(slatSolution.rows).filter(row=>row.layer==="Shading")};
const baseThicknessIntensity=api.catalogueMetrics(thicknessSolution).intensity;
thicknessSolution.rows[0].thickness=0.02;
close(api.catalogueMetrics(thicknessSolution).intensity,baseThicknessIntensity*2);
assert.equal(api.loadCatalogueSolution(thicknessSolution),true);
close(api.grandTotals().project.total/200,baseThicknessIntensity*2);
inputs.get("#cat-title-input").value="Edited shading thickness";
api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
const savedThickness=api.state.catalogue.at(-1);
api.state.rows[0].thickness=0.04;
close(api.catalogueMetrics(savedThickness).intensity,baseThicknessIntensity*2);
const originalDatabase=api.state.materials;
api.state.materials=bundledMaterials;
for(const entry of bundle.filter(entry=>entry.shading)){
  assert.equal(api.loadCatalogueSolution(entry),true);
  for(const row of api.state.rows.filter(row=>row.sourceComment)){
    const derived=api.rowDerived(row);
    assert.ok(derived.material);
    const ratio=entry.shading.type==="slats" ? 0.3/1 : 1;
    const quantity=derived.material.unit==="m3" ? ratio*derived.material.defaultThickness : ratio;
    close(derived.quantity,quantity);
    close(derived.gwpA1A3,derived.material.gwpPerDeclaredUnit*quantity*(1-(row.holesPercent??0)/100));
    if(entry.shading.type==="slats"){
      assert.equal(api.state.shading.orientation,"vertical");
      assert.equal(api.state.shading.depth,0.3);
      assert.equal(api.state.shading.spacing,1);
    }else assert.equal(api.state.facadeShares.Shading,100);
  }
}
api.state.materials=originalDatabase;
console.log("PASS: all eight column-G presets load exact slat geometry, shading shares and perforation with proportional GWP applied once.");
require("node:test")("catalogue edits preserve templates and save each adjusted thumbnail with its composition", () => {
  api.state.materials=bundledMaterials;
  const preset = clone(bundle.find((entry)=>entry.shading?.type==="slats"));
  const presetBefore = JSON.stringify(preset);
  api.state.catalogue=[preset];
  api.state.rows=[];
  assert.equal(api.loadCatalogueSolution(preset),true);
  api.state.catalogueEditingId=preset.id;
  api.state.cataloguePreview="data:image/png;base64,Zmlyc3Qtdmlldw==";
  api.state.shading.depth=0.25;
  api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
  assert.equal(api.state.catalogue.length,2);
  assert.equal(JSON.stringify(api.state.catalogue[0]),presetBefore);
  const personal = api.state.catalogue[1];
  assert.equal(personal.imageUrl,"data:image/png;base64,Zmlyc3Qtdmlldw==");
  assert.equal(personal.shading.depth,0.25);
  assert.equal(personal.source,undefined);
  personal.sortOrders = {"name-asc":1,"fossil-desc":2};
  personal.folder = "Study";
  assert.equal(api.loadCatalogueSolution(api.state.catalogue[1]),true);
  assert.equal(api.state.catalogueEditingId,personal.id,"Opening an unlocked personal solution enables updating it without an explicit edit action");
  api.state.cataloguePreview="data:image/png;base64,c2Vjb25kLXZpZXc=";
  api.state.shading.spacing=0.5;
  api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
  assert.equal(api.state.catalogue.length,2);
  assert.equal(api.state.catalogue[1].id,personal.id);
  assert.equal(api.state.catalogue[1].imageUrl,"data:image/png;base64,c2Vjb25kLXZpZXc=");
  assert.equal(api.state.catalogue[1].shading.spacing,0.5);
  assert.equal(api.state.catalogue[1].folder,"Study");
  assert.deepEqual(clone(api.state.catalogue[1].sortOrders),personal.sortOrders,
    "Editing a composition must retain its independent adjusted sort orders");
  assert.notEqual(api.state.catalogue[1].sortOrders,personal.sortOrders);
  assert.equal(api.state.catalogueEditingId,null);
  const original = JSON.stringify(api.state.catalogue[1]);
  api.loadCatalogueSolution(api.state.catalogue[1]);
  api.state.catalogueSaveAs = true;
  inputs.get("#cat-title-input").value = "  ";
  api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
  assert.equal(api.state.catalogue.length,2,"A copy must have a nonblank name");
  assert.equal(alerts.at(-1),"solutionTitleRequired");
  inputs.get("#cat-title-input").value = "A separate alternative";
  api.state.shading.spacing = 0.75;
  api.onSubmit({target:{id:"catalogue-form"},preventDefault(){}});
  assert.equal(api.state.catalogue.length,3,"Save as creates a new entry even when a personal solution is loaded");
  assert.equal(JSON.stringify(api.state.catalogue[1]),original,"Save as must not mutate the source");
  assert.notEqual(api.state.catalogue[2].id,personal.id);
  assert.equal(api.state.catalogue[2].title,"A separate alternative");
  assert.equal(api.state.catalogue[2].folder,"Study");
  assert.equal(api.state.catalogue[2].shading.spacing,0.75);
  assert.equal(api.state.catalogueSaveAs,false);
  const restored = JSON.parse(storage.get("facade-co2-catalogue"));
  assert.equal(restored[1].imageUrl,api.state.catalogue[1].imageUrl);
  assert.equal(restored[1].shading.spacing,0.5);
  api.state.catalogue[1].locked = true;
  assert.equal(api.loadCatalogueSolution(api.state.catalogue[1]),true);
  assert.equal(api.state.catalogueEditingId,null,"An ordinary load must not enable overwriting a locked solution");
  api.state.materials=originalDatabase;
});

require("node:test")("refreshing a personal thumbnail leaves the saved solution unchanged", () => {
  const personal = { ...clone(item), imageUrl:"old.png", folder:"Study" };
  const locked = { ...personal, id:personal.id+1, locked:true };
  api.state.catalogue = [personal,locked];
  api.state.rows = [];
  api.state.materials = materials;
  const thumbnail = "data:image/png;base64,dXBkYXRlZA==";
  const view = {mode:"total",height:4,yaw:0.25,pitch:0.4,zoom:1,exploded:false};
  context.window.facadeView = {thumbnailView: () => view, snapshotCatalogue(layers,shares,shading,area,pose) {
    assert.deepEqual(Array.from(layers,(layer)=>layer.material?.material),personal.rows.map((row)=>row.material));
    assert.deepEqual(clone(shares),personal.facadeShares);
    assert.equal(area,personal.totalFacadeArea);
    assert.equal(pose,view);
    return thumbnail;
  }};
  assert.equal(api.catalogueThumbnail(personal).thumbnail,"old.png","Legacy and uploaded images are not regenerated");
  assert.equal(api.refreshCatalogueThumbnail(locked),false);
  assert.equal(api.refreshCatalogueThumbnail(personal),true,alerts.at(-1));
  const expected = [{...personal,imageUrl:thumbnail,thumbnailView:view},locked];
  assert.deepEqual(clone(api.state.catalogue),expected);
  assert.deepEqual(JSON.parse(storage.get("facade-co2-catalogue")).filter((entry)=>!entry.deletedAt),expected);
  assert.equal(api.catalogueThumbnail(api.state.catalogue[0]).thumbnail,thumbnail);
  assert.match(api.catalogueThumbnailNote(view,1,200),/catalogueFullViewNote/);
  assert.equal(api.catalogueThumbnailNote({mode:"unit"},1),"");
});
require("node:test")("catalogue cards explain normalization for older saved thumbnails without replacing them", () => {
  const legacy = { ...clone(item), imageUrl:"old.png" };
  const sample = { ...legacy, id:legacy.id+1, thumbnailView:{mode:"unit"} };
  const preset = { ...legacy, id:legacy.id+2, imageUrl:null, source:"excel", facadeShares:null };
  const oldFacadeView = context.window.facadeView;
  context.window.facadeView = { thumbnail: () => "preset.png", snapshotCatalogue: () => "sample.png" };
  context.document.createElement = () => ({
    get firstElementChild() {
      return {
        html:this.innerHTML,
        cards:[],
        appendChild(card) { this.cards.push(card.html); },
        addEventListener() {},
      };
    },
  });
  try {
    const { cards } = api.renderCatalogueGrid([legacy,sample,preset]);
    const legacyCard = cards.find((card) => card.includes('src="old.png"'));
    assert.match(legacyCard,/catalogueFullViewNote 200 ÷ 2 = 100/);
    assert.doesNotMatch(cards.find((card) => card.includes('src="sample.png"')),/catalogue-thumbnail-note/);
    const presetCard = cards.find((card) => card.includes('src="preset.png"'));
    assert.doesNotMatch(presetCard,/catalogue-thumbnail-note/);
    assert.doesNotMatch(presetCard,/catalogueAutomaticAreas/);
  } finally {
    delete context.document.createElement;
    context.window.facadeView = oldFacadeView;
  }
});
require("node:test")("personal folders persist, accept moves and reject invalid or unsaved changes", () => {
  api.state.catalogueFolders = [];
  const personal = {id:900010,title:"Folder test",rows:[]};
  const preset = clone(bundle[0]);
  api.saveCatalogue([personal,preset]);
  assert.equal(api.createCatalogueFolder(" Study "),true);
  assert.equal(api.createCatalogueFolder("Other"),true);
  assert.equal(api.createCatalogueFolder("study"),false);
  assert.equal(api.createCatalogueFolder(" "),false);
  assert.equal(api.moveCatalogueToFolder(personal.id,"Study"),true);
  assert.equal(api.state.catalogue[0].folder,"Study");
  assert.equal(api.moveCatalogueToFolder(preset.id,"Study"),false,"Excel families are not personal folders");
  assert.equal(api.moveCatalogueToFolder(personal.id,"Missing"),false);
  const restored = {window:{i18n:context.window.i18n},localStorage:context.localStorage};
  vm.createContext(restored);
  vm.runInContext(source.replace("\n  init();","\n  window.restored = state;"),restored);
  assert.deepEqual(clone(restored.window.restored.catalogueFolders),["Study","Other"]);
  assert.equal(restored.window.restored.catalogue[0].folder,"Study");
  assert.equal(api.moveCatalogueToFolder(personal.id,""),true);
  assert.equal(api.state.catalogue[0].folder,"");
  api.state.catalogueDraggingId = personal.id;
  let prevented = false;
  api.onCatalogueFolderDrop({currentTarget:{dataset:{catalogueFolderTarget:"Other"},classList:{remove(){}}},
    preventDefault(){prevented=true;},stopPropagation(){}});
  assert.equal(prevented,true,"A folder accepts an internal solution drop");
  assert.equal(api.state.catalogue[0].folder,"Other");
  assert.equal(api.state.catalogueDraggingId,null,"Completing a drop clears the drag state");
  api.state.catalogueDraggingId = personal.id;
  api.onCatalogueFolderDrop({currentTarget:{dataset:{catalogueFolderTarget:""},classList:{remove(){}}},
    preventDefault(){},stopPropagation(){}});
  assert.equal(api.state.catalogue[0].folder,"","Dropping on unfiled solutions moves out of a folder");
  api.moveCatalogueToFolder(personal.id,"Study");
  api.state.catalogueManualFolder = "Study";
  assert.equal(api.updateCatalogueFolder("Study","Renamed"),true);
  assert.equal(api.state.catalogue[0].folder,"Renamed");
  assert.equal(api.state.catalogueManualFolder,"Renamed");
  assert.equal(api.updateCatalogueFolder("Renamed","other"),false,"Renaming cannot collide with another folder");
  allowReplacement = false;
  assert.equal(api.updateCatalogueFolder("Renamed",null),false);
  assert.equal(api.state.catalogue[0].folder,"Renamed","Cancelling deletion preserves folder membership");
  allowReplacement = true;
  assert.equal(api.updateCatalogueFolder("Renamed",null),true);
  assert.equal(api.state.catalogue[0].folder,"");
  assert.equal(api.state.catalogue.length,2,"Deleting a folder preserves all its solutions");
  assert.equal(api.state.catalogueManualFolder,"");
  const savedEntries = storage.get("facade-co2-catalogue");
  const savedFolders = JSON.stringify(api.state.catalogueFolders);
  const normalWrite = context.localStorage.setItem;
  context.localStorage.setItem = (key,value) => {
    if (key === "facade-co2-catalogue-folders") throw Error("Folder quota");
    normalWrite(key,value);
  };
  try {
    assert.equal(api.updateCatalogueFolder("Other","Not saved"),false);
    assert.equal(storage.get("facade-co2-catalogue"),savedEntries,"A failed second write restores the persisted solutions");
    assert.equal(JSON.stringify(api.state.catalogueFolders),savedFolders);
  } finally { context.localStorage.setItem = normalWrite; }
  const before = JSON.stringify(api.state.catalogueFolders);
  const write = context.localStorage.setItem;
  context.localStorage.setItem = () => {throw Error("Quota exceeded");};
  try {
    assert.equal(api.createCatalogueFolder("Not saved"),false);
    assert.equal(JSON.stringify(api.state.catalogueFolders),before);
    assert.ok(alerts.at(-1).includes("catalogueSaveError"));
  } finally { context.localStorage.setItem = write; }
});
require("node:test")("personal solutions persist, transfer additively and export portable images", async () => {
  const personal = clone(savedThickness);
  personal.id = 900001;
  personal.imageUrl = "data:image/jpeg;base64,cGhvdG8=";
  const preset = clone(bundle[0]);
  assert.equal(api.saveCatalogue([preset, personal]), true);
  const saved = storage.get("facade-co2-catalogue");
  const reloadedContext = {
    window: { i18n: context.window.i18n },
    localStorage: context.localStorage,
  };
  vm.createContext(reloadedContext);
  vm.runInContext(source.replace("\n  init();", "\n  window.savedCatalogue = state.catalogue;"), reloadedContext);
  assert.deepEqual(clone(reloadedContext.window.savedCatalogue), [preset, personal],
    "A new page execution must restore the exact saved composition, geometry and images");
  api.mergeBundledCatalogue(bundle);
  assert.ok(api.state.catalogue.some((entry) => entry.id === personal.id),
    "Updating Excel presets must not remove personal solutions");

  const portable = await api.portableCatalogue();
  assert.deepEqual(clone(portable), [personal], "Export personal solutions, not the bundled Excel presets");
  assert.equal(api.mergeImportedCatalogue([{...clone(personal),sortOrders:{"name-asc":3}}]),0,
    "Adjusted display ordering must not turn a repeated import into a duplicate solution");
  assert.equal(api.mergeImportedCatalogue([{...clone(personal),folder:"Elsewhere"}]),0,
    "Folder placement must not turn a repeated import into a duplicate solution");
  const received = { ...clone(personal), title: "From another person" };
  assert.equal(api.mergeImportedCatalogue([received]), 1);
  assert.equal(api.state.catalogue.filter((entry) => entry.id === personal.id).length, 1);
  assert.equal(new Set(api.state.catalogue.map((entry) => entry.id)).size, api.state.catalogue.length);
  assert.ok(api.state.catalogue.some((entry) => entry.title === received.title && entry.id !== personal.id),
    "ID collisions must preserve both different solutions");
  assert.equal(api.mergeImportedCatalogue([received]), 0, "Importing a file twice must not duplicate solutions");
  assert.equal(api.mergeImportedCatalogue([preset]), 0, "Older full backups must not duplicate Excel presets");
  assert.deepEqual(clone(api.state.catalogue.find((entry) => entry.id === personal.id)), personal);
  const beforeInvalid = JSON.stringify(api.state.catalogue);
  assert.throws(() => api.mergeImportedCatalogue([{ title: "Invalid" }]), /catalogueInvalid/);
  assert.equal(JSON.stringify(api.state.catalogue), beforeInvalid);

  const originalSetItem = context.localStorage.setItem;
  context.localStorage.setItem = () => { throw new Error("Quota exceeded"); };
  assert.equal(api.mergeImportedCatalogue([{ ...received, id: 7000, title: "Unsaved" }]), null);
  assert.equal(JSON.stringify(api.state.catalogue), beforeInvalid, "Failed writes must not appear saved");
  assert.ok(alerts.at(-1).includes("catalogueSaveError"));
  context.localStorage.setItem = originalSetItem;
  assert.equal(storage.get("facade-co2-catalogue"), beforeInvalid);

  let fetchCount = 0;
  context.fetch = async (url) => {
    fetchCount++;
    assert.equal(url, "data/catalogue-images/test.jpg");
    return { ok: true, blob: async () => ({ type: "image/jpeg" }) };
  };
  context.FileReader = class {
    readAsDataURL() { this.result = "data:image/jpeg;base64,cG9ydGFibGU="; this.onload(); }
  };
  api.saveCatalogue([{ ...personal, imageUrl: "data/catalogue-images/test.jpg" }]);
  const beforeExport = JSON.stringify(api.state.catalogue);
  const withImage = await api.portableCatalogue();
  assert.equal(withImage[0].imageUrl, "data:image/jpeg;base64,cG9ydGFibGU=");
  assert.equal(JSON.stringify(api.state.catalogue), beforeExport, "Export must not mutate saved entries");
  const writes = [];
  let closed = false;
  context.window.showSaveFilePicker = async (options) => {
    assert.equal(options.suggestedName, "my-facade-catalogue.json");
    return { createWritable: async () => ({
      write: async (text) => writes.push(text),
      close: async () => { closed = true; },
    }) };
  };
  await api.downloadCatalogue();
  assert.deepEqual(JSON.parse(writes[0]), clone(withImage));
  assert.equal(closed, true, "The selected local file must be fully written");
  context.window.showSaveFilePicker = async () => { throw { name: "AbortError" }; };
  const alertsBeforeCancel = alerts.length;
  await api.downloadCatalogue();
  assert.equal(alerts.length, alertsBeforeCancel);
  assert.equal(fetchCount, 2, "Cancelling export must not fetch images or write files");
  context.window.showSaveFilePicker = async () => { throw new Error("Disk unavailable"); };
  await api.downloadCatalogue();
  assert.ok(alerts.at(-1).includes("catalogueExportError"));
  context.fetch = async () => ({ ok: false, status: 404 });
  await assert.rejects(api.portableCatalogue(), /HTTP 404/);
  assert.equal(JSON.stringify(api.state.catalogue), beforeExport);
  assert.ok(saved.includes("rows"));
});
