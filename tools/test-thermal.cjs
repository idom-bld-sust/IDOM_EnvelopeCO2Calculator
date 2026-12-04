const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "thermal.js"), "utf8"), context);
const t = context.window.thermal;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
const layer = (thickness, conductivity) => ({ material: { layer: "Opaque", thermalConductivity: conductivity }, thickness });
const layers = [layer(0.015, 0.25), layer(0.2, 0.8), layer(0.1, 0.04)];
const opaque = t.opaque(layers);
close(opaque.resistance, 0.13 + 0.06 + 0.25 + 2.5 + 0.04);
close(opaque.u, 1 / 2.98);
assert.equal(opaque.incomplete, false);
const gap = { material: { layer: "Opaque", material: "Ventilated air gap" } };
const ventilated = t.opaque([...layers, gap, layer(0.3, 0.02)]);
close(ventilated.resistance, 0.13 + 0.06 + 0.25 + 2.5 + 0.13);
assert.equal(ventilated.details[3].status, "gap");
assert.equal(ventilated.details[4].status, "exterior");
assert.equal(ventilated.rse, 0.13);
const transparent = { material: { layer: "Transparent", thermalConductivity: 0.01 }, thickness: 1 };
close(t.opaque([...layers, transparent]).u, opaque.u);
const partial = t.opaque([...layers, layer(0.1, null), layer("X", 0.04), layer(-1, 0.04), layer(1, 0)]);
assert.equal(partial.incomplete, true);
close(partial.u, opaque.u);
assert.equal(t.opaque([layer(1, null)]).u, null);
assert.equal(t.opaque([gap, ...layers]).u, null);
assert.equal(t.opaque([...layers, gap, layer(1, null)]).incomplete, false);
close(t.opaque([layer("0,1", "0,04")]).u, 1 / 2.67);
assert.equal(t.number(""), null);
assert.equal(t.number("X"), null);
assert.equal(t.number(Infinity), null);
assert.equal(t.number(true), null);
const glass = { layer: "Transparent", category: "Glazing", materialType: "Double glazed", material: "Glass", windowUValue: 1.4 };
assert.equal(t.glazing([]).count, 0);
assert.equal(t.glazing([{ material: glass }]).uw, 1.4);
assert.equal(t.glazing([{ material: glass }, { material: { ...glass } }]).count, 1);
const ambiguous = t.glazing([{ material: glass }, { material: { ...glass, material: "Other glass", windowUValue: 0.9 } }]);
assert.equal(ambiguous.count, 2);
assert.equal(ambiguous.material, null);
assert.equal(ambiguous.uw, null);
assert.equal(t.glazing([{ material: { ...glass, layer: "Shading" } }]).count, 0);
assert.equal(t.glazing([{ material: { ...glass, windowUValue: null } }]).uw, null);
const glassUg = { ...glass, windowUValue: null, thermalConductivity: 1.1 };
assert.equal(t.glazing([{ material: glassUg }]).u, 1.1);
assert.equal(t.glazing([{ material: glassUg }]).basis, "glass");
assert.equal(t.glazing([{ material: glassUg }]).uw, null, "Glass Ug must not become a complete-window Uw for CTE");
const declaredGlass = { ...glassUg, thermalTransmittance: 0.9, thermalConductivity: "X" };
assert.equal(t.glazing([{ material: declaredGlass }]).u, 0.9);
assert.equal(t.glazing([{ material: { ...declaredGlass, thermalConductivity: 100 } }]).u, 0.9);
assert.equal(t.glazing([{ material: { ...declaredGlass, thermalTransmittance: "X", thermalConductivity: 100 } }]).u, null);
assert.equal(t.glazing([{ material: { ...declaredGlass, windowUValue: 1.4 } }]).u, 1.4);
assert.equal(t.glazing([{ material: { ...glassUg, windowUValue: 1.4 } }]).u, 1.4);
assert.equal(t.glazing([{ material: { ...glassUg, windowUValue: "invalid" } }]).u, null, "Invalid explicit Uw must not silently fall back");
assert.equal(t.glazing([{ material: glassUg }, { material: { ...glassUg } }]).materials.length, 1);
const importedGlass = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "materials.json"), "utf8")).materials
  .filter((material) => material.layer === "Transparent" && material.category === "Glazing");
assert.deepEqual(importedGlass.map((material) => t.glazing([{ material }]).u), [1, 1.5, 1.1, 1.4, 1, 0.9, 0.7]);
for (const fraction of [0, 0.2, 0.6, 1]) {
  close(t.facade(opaque.u, 1.1, fraction), (opaque.u * (100 - fraction * 100) + 1.1 * fraction * 100) / 100);
}
for (const [raw, expected] of [
  ["A1 (no reaction to fire)", "A1"], ["A2-s1,d0", "A2"], ["A2, s1-d0", "A2"],
  ["A2 s1, d0", "A2"], ["B-s1-d0", "B"], ["B-s3,d0", "B"], ["D-s2, d0", "D"],
  ["E", "E"], ["f", "F"], ["C", "C"], ["A+", null], [null, null], ["Blue", null],
]) {
  const result = t.fireClass([{ material: { fireReaction: raw } }]);
  assert.equal(result.className, expected, raw);
  assert.equal(result.missing, !expected, raw);
}
const classes = ["A1", "A2", "B", "C", "D", "E", "F"];
const fireLayer = (fireReaction, material = fireReaction, layerName = "Opaque") =>
  ({ material: { layer: layerName, material, fireReaction } });
const fireComposition = [
  fireLayer("A2-s1,d0", "Gypsum"), fireLayer("E", "Insulation"), gap,
  fireLayer("F", "Unknown panel"), fireLayer("A1", "Outer sheet"),
  fireLayer(null, "Unclassified board"), fireLayer("B-s1,d0", "Shading", "Shading"),
];
const fireSnapshot = JSON.stringify(fireComposition);
const report = t.fireLayers(fireComposition);
assert.equal(report.details.length, fireComposition.length);
assert.deepEqual(Array.from(report.details, (detail) => detail.material.material),
  fireComposition.map((detail) => detail.material.material));
assert.equal(report.details[0].className, "A2");
assert.equal(report.details[1].protectors.length, 1);
assert.equal(report.details[1].protectors[0].material.material, "Gypsum");
assert.equal(report.details[1].protectors[0].side, "inside");
assert.equal(report.details[1].cavityAdjacent, true, "Protection on one face must not hide cavity exposure on the other");
assert.equal(report.details[2].gap, true);
assert.equal(report.details[2].className, null);
assert.equal(report.details[3].protectors[0].side, "outside");
assert.equal(report.details[3].combustible, false, "F must not be assumed to prove high combustibility");
assert.equal(report.details[5].className, null);
assert.equal(report.details[5].protectors.length, 0, "Do not invent protective performance for unclassified products");
assert.equal(report.details[6].protectors.length, 0, "Do not assume shading is part of a continuous wall");
assert.equal(report.hasGap, true);
assert.deepEqual(Array.from(report.exposed, (detail) => detail.material.material), ["Insulation"]);
assert.deepEqual(Array.from(report.uncertainExposure, (detail) => detail.material.material), ["Unknown panel"]);
assert.equal(JSON.stringify(fireComposition), fireSnapshot, "Screening must not alter classes or composition");
for (const className of ["B", "C", "D", "E", "F"]) {
  const screened = t.fireLayers([fireLayer("A1"), fireLayer(className), fireLayer("A2")]);
  assert.equal(screened.details[1].protectors.length, 2);
  assert.equal(screened.hasGap, false);
  assert.equal(screened.exposed.length, 0);
}
assert.equal(t.fireLayers([fireLayer("A1"), gap, fireLayer("E")]).details[2].protectors.length, 0,
  "Do not infer protection across a cavity");
assert.equal(t.fireLayers([fireLayer("A1"), { material: null }, fireLayer("E")]).details[2].protectors.length, 0,
  "Do not infer protection across unresolved layers");
assert.equal(t.fireLayers([fireLayer("A1"), fireLayer("E", "Glass", "Transparent")]).details[1].protectors.length, 0);
assert.equal(t.fireLayers([gap, { material: null }]).uncertainExposure.length, 0);
assert.equal(t.fireLayers([gap, fireLayer(null)]).uncertainExposure.length, 1);
assert.equal(t.fireLayers([gap, fireLayer("A1")]).exposed.length, 0);
assert.equal(t.fireLayers([gap]).hasGap, true);
assert.equal(t.fireLayers([{ material: { layer: "Opaque", category: "Air gap", fireReaction: "F" } }]).hasGap, true);
assert.equal(t.fireLayers([{ material: { layer: "Transparent", category: "Curtain wall system" } }]).hasCurtainWall, true);
assert.equal(t.fireLayers([{ material: { layer: "Transparent", category: "Curtain wall moullions and transoms" } }]).hasCurtainWall, true);
assert.equal(t.fireLayers([{ material: { layer: "Transparent", category: "Curtain wall other elements" } }]).hasCurtainWall, true);
assert.equal(t.fireLayers([{ material: { layer: "Transparent", category: "Window frame" } }]).hasCurtainWall, false);
assert.equal(t.fireLayers([fireLayer("B"), fireLayer("D")]).details[1].protectors[0].material.fireReaction, "B");
assert.equal(t.fireLayers([fireLayer("D"), fireLayer("D")]).details[1].protectors.length, 0);
assert.equal(t.fireLayers([]).details.length, 0);
console.log("PASS: per-layer fire classes, full suffix preservation, conservative adjacent A1/A2 protection, cavity-facing exposure, F/unknown distinction, no invented class upgrades.");
for (let index = 0; index < classes.length; index++) {
  assert.equal(t.fireClass(classes.slice(0, index + 1).reverse().map((fireReaction) =>
    ({ material: { fireReaction } }))).className, classes[index]);
}
const exteriorFire = t.fireClass([
  { material: { layer: "Opaque", fireReaction: "A1" } }, gap,
  { material: { layer: "Opaque", fireReaction: "F" } },
]);
assert.equal(exteriorFire.className, "F");
assert.equal(exteriorFire.missing, false);
assert.equal(t.fireClass([{ material: { fireReaction: "A1" } }, { material: { fireReaction: "A+" } }]).missing, true);
const exteriorMaterials = [
  { material: { layer: "Opaque", category: "Interior Finish", fireReaction: "F" } },
  { material: { layer: "Opaque", category: "Load bearing", fireReaction: "E" } },
  gap,
  { material: { layer: "Opaque", category: "Exterior finish", fireReaction: "A2-s1,d0" } },
  { material: { layer: "Shading", category: "Shading", fireReaction: "D-s2, d0" } },
  { material: { layer: "Shading", category: "Substructure", fireReaction: "F" } },
];
assert.equal(t.fireClass(exteriorMaterials).className, "F");
assert.equal(t.exteriorFireClass(exteriorMaterials).className, "E");
assert.equal(t.exteriorFireClass([...exteriorMaterials].reverse()).className, "A2");
assert.equal(t.exteriorFireClass(exteriorMaterials).missing, false);
assert.equal(t.exteriorFireClass(exteriorMaterials.slice(0, 4)).className, "E");
assert.equal(t.exteriorFireClass(exteriorMaterials.slice(4, 5)).className, "D");
assert.equal(t.exteriorFireClass(exteriorMaterials.slice(0, 3)).className, "E");
assert.equal(t.exteriorFireClass([]).className, null);
const exteriorUnknown = [{ material: { layer: "Opaque", category: "Exterior finish", fireReaction: "A+" } }];
assert.equal(t.exteriorFireClass(exteriorUnknown).className, null);
assert.equal(t.exteriorFireClass(exteriorUnknown).missing, true);
const etics = [
  fireLayer("E", "Insulation"),
  { material: { layer: "Opaque", category: "Exterior finish", material: "Render", fireReaction: "B-s1,d0" } },
  { material: { layer: "Shading", category: "Shading", fireReaction: "F" } },
];
assert.equal(t.exteriorFireClass(etics).className, "B", "ETICS uses the render, not insulation or independent shading");
assert.equal(t.exteriorFireClass([etics[0], gap, etics[1]]).className, "E", "Ventilated facade uses the inner cavity face");
const protectedCavity = [etics[0], fireLayer("A2", "Protective mortar"), gap, etics[1]];
assert.equal(t.exteriorFireClass(protectedCavity).className, "A2", "Use the immediately adjacent protection, not deeper insulation");
assert.equal(t.exteriorFireClass([gap, etics[1]]).className, null, "Do not replace an absent inner face with outer cladding");
assert.equal(t.exteriorFireClass([fireLayer(null), gap, etics[1]]).missing, true, "Unknown cavity face must remain unknown");
assert.equal(t.exteriorFireClass([...protectedCavity, gap, fireLayer("A1")]).className, "B", "Several cavities use their worst inner face");
assert.equal(t.exteriorFireClass([etics[0], etics[1], { ...etics[1], material: { ...etics[1].material, fireReaction: "A1" } }]).className,
  "A1", "Use the last exterior finish in calculator order");
assert.equal(t.exteriorFireClass([{ material: { layer: "Transparent", category: "Exterior finish", fireReaction: "B" } }]).className,
  "B", "Preserve exterior-finish screening in transparent-only assemblies");
close(t.openingFraction("percentage", 25, 100).fraction, 0.25);
close(t.openingFraction("area", 25, 100).fraction, 0.25);
assert.equal(t.openingFraction("area", 101, 100).error, "openings-area");
for (const amount of [null, "", -1, Infinity]) assert.equal(t.openingFraction("percentage", amount, 100).fraction, null);
assert.equal(t.openingFraction("percentage", 101, 100).fraction, null);
close(t.facade(0.3, 1.4, 0.25), 0.575);
close(t.facade(0.3, null, 0), 0.3);
close(t.facade(null, 1.4, 1), 1.4);
assert.equal(t.facade(0.3, null, 0.25), null);
assert.equal(t.facade(null, 1.4, 0.25), null);
assert.equal(t.facade(0.3, 1.4, null), null);
assert.equal(t.facade(0.3, 1.4, 2), null);
assert.equal(Object.keys(t.PROVINCES).length, 52);
assert.equal(t.climateZone("Madrid", 500), "C3");
assert.equal(t.climateZone("Madrid", 500.1), "D3");
assert.equal(t.climateZone("Madrid", 950), "D3");
assert.equal(t.climateZone("Madrid", 950.1), "D2");
assert.equal(t.climateZone("Madrid", 1000.1), "E1");
assert.equal(t.climateZone("Palmas, Las", 350), "alpha3");
assert.equal(t.climateZone("Santa Cruz de Tenerife", 350.1), "A2");
assert.equal(t.climateZone("Santa Cruz de Tenerife", 750.1), "B2");
assert.equal(t.climateZone("Santa Cruz de Tenerife", 1000.1), "C2");
assert.equal(t.climateZone("Sevilla", -2), "B4");
assert.equal(t.climateZone("Madrid", null), null);
assert.equal(t.climateZone("Paris", 30), null);
for (const [province, bands] of Object.entries(t.PROVINCES)) {
  bands.forEach(([max, zone], index) => {
    assert.equal(t.climateZone(province, max ?? 2500), zone);
    if (max != null) assert.equal(t.climateZone(province, max + 0.01), bands[index + 1][1]);
  });
}
assert.equal(t.provinceFromAddress({ country_code: "es", state: "Comunidad de Madrid" }), "Madrid");
assert.equal(t.provinceFromAddress({ country_code: "es", province: "Madrid" }), "Madrid");
assert.equal(t.provinceFromAddress({ country_code: "es", province: "Álava" }), "Araba/Álava");
assert.equal(t.provinceFromAddress({ country_code: "es", province: "A Coruña" }), "Coruña, A");
assert.equal(t.provinceFromAddress({ country_code: "fr", province: "Madrid" }), null);
const indicators = [0.6999, 0.7, 0.99, 1, 1.2].map((ratio) => t.indicator(ratio, 1));
assert.deepEqual(indicators.map((result) => result.color), ["green", "yellow", "yellow", "red", "red"]);
assert.equal(indicators[3].withinLimit, true);
assert.equal(indicators[4].withinLimit, false);
const comparison = t.cte(0.3, 1.4, 0.25, "D3", false);
assert.equal(comparison.status, "within");
close(comparison.reference, 0.75 * 0.41 + 0.25 * 1.8);
assert.equal(t.cte(0.42, 1.4, 0.25, "D3", false).status, "exceeded");
assert.equal(t.cte(0.3, 1.81, 0.25, "D3", false).status, "exceeded");
assert.equal(t.cte(0.3, 1.4, 0.25, "D3", true).status, "incomplete");
assert.equal(t.cte(0.3, null, 0.25, "D3", false).status, "incomplete");
assert.equal(t.cte(0.3, null, 0, "D3", false).status, "within");
assert.equal(t.cte(null, 1.4, 1, "D3", true).status, "within");
assert.equal(t.cte(0.3, 1.4, 0.25, "invalid", false), null);
assert.equal(t.cte(0.3, 1.4, -0.1, "D3", false), null);
assert.equal(t.cte(0.3, 1.4, 1.1, "D3", false), null);
close(t.cte(0.3, null, 0, "alpha3", false).limits.wall, 0.8);
console.log("PASS: ISO 6946 resistances, ventilated cutoff, missing layers, openings/Uw weighting, 52 CTE provinces and every altitude breakpoint, component limits, exact 70%/100% thresholds.");
