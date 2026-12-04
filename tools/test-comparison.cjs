const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname,"..");
const storage = new Map();
const context = {
  window:{i18n:{t:(key)=>key,getLang:()=>"en"}},
  document:{querySelector:()=>null},
  localStorage:{getItem:(key)=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
  alert:(message)=>{throw Error(message);},
  confirm:()=>true,
};
vm.createContext(context);
for (const file of ["calc.js","thermal.js"]) vm.runInContext(fs.readFileSync(path.join(root,file),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"app.js"),"utf8").replace("\n  init();",`
  render = () => {};
  window.testApi = {state,catalogueComparisonMetrics,catalogueMetrics,sortedCatalogue,moveCatalogue,
    comparisonDifference,comparisonPie,comparisonBars,comparisonSharePies,comparisonLayerEntries,onComparisonHover,precise,loadCatalogueSolution,grandTotals,combinedProjectGwp,
    comparisonChartData,comparisonChartSvg,chartTextLines,comparisonShareEntries};`),context);
const api = context.window.testApi;
const clone = (value)=>JSON.parse(JSON.stringify(value));
const close = (actual,expected)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
const wall = {layer:"Opaque",category:"Main layer",materialType:"Wood/timber",material:"Wall",country:"Spain",
  unit:"m3",defaultThickness:0.1,conversionNumbers:[1],thermalConductivity:0.2,gwpPerDeclaredUnit:100,biogenicCarbon:-200};
const glass = {layer:"Transparent",category:"Glazing",materialType:"Double glazed",material:"Glass",country:"Spain",
  unit:"m2",defaultThickness:0.02,thermalTransmittance:1.4,windowUValue:1.8,gwpPerDeclaredUnit:50,biogenicCarbon:2};
const screen = {layer:"Shading",category:"Shading",materialType:"Metal",material:"Screen",country:"Spain",
  unit:"m2",defaultThickness:0.02,gwpPerDeclaredUnit:10,biogenicCarbon:1};
const gap = {layer:"Opaque",category:"Air gap",materialType:"Air",material:"Ventilated air gap",country:"",
  unit:"m2",gwpPerDeclaredUnit:0,biogenicCarbon:null,thermalRole:"ventilated-air-gap"};
api.state.materials = [wall,glass,screen,gap];
api.state.rows = [{material:"Do not change the calculator"}];
api.state.shading = {type:"slats",depth:10,spacing:0.1};
const item = {id:1,title:"Zulu",functionalUnitArea:2,totalFacadeArea:100,
  facadeShares:{Opaque:60,Transparent:40,Shading:25},shading:{type:"continuous"},
  rows:[{...wall,quantity:null,thickness:0.2},{...glass,quantity:null},
    {...screen,quantity:null,thickness:0.04,holesPercent:25}]};
const stateBefore = JSON.stringify({rows:api.state.rows,shading:api.state.shading});
const sourceBefore = JSON.stringify(item);
const metrics = api.catalogueComparisonMetrics(item);
close(metrics.fossil,35.75);
close(metrics.combined,12.925);
assert.deepEqual(clone(metrics.layers.map((row)=>row.fossil)),[12,20,3.75]);
assert.deepEqual(clone(metrics.layers.map((row)=>row.combined)),[-12,20.8,4.125]);
close(metrics.types.reduce((sum,type)=>sum+type.combined,0),metrics.combined);
close(metrics.uOpaque,1/1.17);
close(metrics.uOpening,1.8);
close(metrics.uFacade,0.6/1.17+0.4*1.8);
assert.equal(metrics.glassOnly,false);
assert.equal(metrics.thermalPartial,false);
assert.equal(JSON.stringify(item),sourceBefore);
assert.equal(JSON.stringify({rows:api.state.rows,shading:api.state.shading}),stateBefore);
const scaled = clone(item);
scaled.functionalUnitArea = 5;
scaled.totalFacadeArea = 300;
close(api.catalogueComparisonMetrics(scaled).combined,metrics.combined);
close(api.catalogueComparisonMetrics(scaled).fossil,api.catalogueMetrics(scaled).intensity);
const thicker = clone(item);
thicker.id = 2; thicker.title = "Bravo"; thicker.rows[0].thickness = 0.4;
close(api.catalogueComparisonMetrics(thicker).combined,0.925);
close(api.catalogueComparisonMetrics(thicker).uOpaque,1/2.17);
const slats = clone(item);
slats.shading = {type:"slats",depthMode:"real",orientation:"horizontal",depth:0.4,spacing:0.2,angle:0};
close(api.catalogueComparisonMetrics(slats).layers[2].combined,33,"Slats apply D/S, thickness and perforation once, without the continuous share");
glass.biogenicCarbon = null;
assert.equal(api.catalogueComparisonMetrics(item).combined,null);
close(api.catalogueComparisonMetrics(item).fossil,35.75);
const noGlass = clone(item);
noGlass.facadeShares = {Opaque:100,Transparent:0,Shading:0};
close(api.catalogueComparisonMetrics(noGlass).combined,-20);
glass.biogenicCarbon = 2;
glass.windowUValue = null;
close(api.catalogueComparisonMetrics(item).uOpening,1.4);
assert.equal(api.catalogueComparisonMetrics(item).glassOnly,true);
wall.thermalConductivity = null;
assert.equal(api.catalogueComparisonMetrics(item).thermalPartial,true);
assert.equal(api.catalogueComparisonMetrics(item).uOpaque,null);
wall.thermalConductivity = 0.2;
const ventilated = clone(noGlass);
ventilated.rows = [ventilated.rows[0],{...gap,quantity:null},{...screen,layer:"Opaque",material:"Unknown exterior",quantity:null}];
const gapMetrics = api.catalogueComparisonMetrics(ventilated);
close(gapMetrics.uOpaque,1/1.26);
assert.equal(gapMetrics.thermalPartial,true,"Unresolved products are flagged even outside a cavity");
assert.equal(api.catalogueComparisonMetrics({id:9,title:"Legacy"}).combined,null);
const bad = {id:3,title:"Alpha",rows:[{...wall,material:"Removed",quantity:null}]};
api.state.catalogue = [item,thicker,bad];
const ids = ()=>clone(api.sortedCatalogue(api.state.catalogue).map((entry)=>entry.id));
api.state.catalogueSort = "name-asc";
assert.deepEqual(ids(),[3,2,1]);
api.state.catalogueSort = "fossil-asc";
assert.deepEqual(ids(),[1,2,3]);
api.state.catalogueSort = "fossil-desc";
assert.deepEqual(ids(),[2,1,3],"Unavailable carbon remains last in either direction");
api.state.catalogueSort = "combined-asc";
assert.deepEqual(ids(),[2,1,3],"Sorting combined GWP respects negative biogenic contributions");
assert.equal(api.moveCatalogue(1,3,true),true);
assert.deepEqual(ids(),[2,3,1]);
assert.deepEqual(JSON.parse(storage.get("facade-co2-catalogue")).map((entry)=>entry.id),[2,3,1]);
api.state.catalogueSort = "name-desc";
assert.deepEqual(ids(),[1,2,3],"An adjusted carbon order does not override name sorting");
assert.equal(api.moveCatalogue(3,1),true);
assert.deepEqual(ids(),[3,1,2],"Cards can also move under name sorting");
api.state.catalogue = JSON.parse(storage.get("facade-co2-catalogue"));
api.state.catalogueSort = "combined-asc";
assert.deepEqual(ids(),[2,3,1],"Each criterion's adjusted order survives persisted catalogue restoration");
api.state.catalogueSort = "name-desc";
assert.deepEqual(ids(),[3,1,2],"Name adjustments are saved independently");
close(api.comparisonDifference(80,100),-20);
close(api.comparisonDifference(-20,-10),-100);
assert.equal(api.comparisonDifference(5,0),null);
assert.equal(api.comparisonDifference(null,10),null);
assert.equal(api.comparisonDifference(1,Number.MIN_VALUE),null,"Nonfinite percentage changes are unavailable");
api.state.comparisonMode = "percent";
const pie = api.comparisonPie([{label:"Positive",value:3,reference:4},{label:"Negative",value:-1,reference:-2}]);
assert.ok(pie.includes("-25.00%")&&pie.includes("50.00%")&&pie.includes("comparisonMagnitude"));
assert.deepEqual([...pie.matchAll(/<title>(.*?)<\/title>/g)].map(match=>match[1]),
  ["3.000 kgCO₂e/m² · 75.00% comparisonPiePortion","-1.000 kgCO₂e/m² · 25.00% comparisonPiePortion"],
  "Sector tooltips retain signed carbon and show each sector's share of the 100% chart, not reference reduction");
assert.ok(!pie.includes("comparisonDistribution100")&&!pie.includes("comparisonChangePercent"),"Removed captions are not rendered");
assert.match(pie,/class="comparison-pie-total"[^]*?>2\.00 kgCO₂e\/m²<\/strong>/,
  "The total beneath each pie is the signed net contribution, not the sum of magnitudes");
assert.equal((pie.match(/<path /g)||[]).length,2,"Negative values must retain their absolute-magnitude sectors");
assert.ok(api.comparisonPie([{label:"One",value:4}]).includes("<circle"));
assert.ok(api.comparisonPie([{label:"One",value:4}]).includes("100.00% comparisonPiePortion"));
assert.ok(!/NaN|Infinity/.test(api.comparisonPie([{label:"Zero",value:0}])),"Zero totals must not divide by zero in tooltips");
assert.ok(api.comparisonPie([{label:"Zero",value:0}]).includes("comparisonZero"));
assert.ok(api.comparisonPie([{label:"Missing",value:null}]).includes("comparisonMissing"));
assert.ok(api.comparisonPie([]).includes("comparisonMissing"));
assert.ok(api.comparisonBars([{label:"Option",value:5}],0,"kgCO₂e/m²").includes("comparisonReferenceZero"));
assert.ok(api.comparisonBars([{label:"Small reduction",value:95}],100,"kgCO₂e/m²").includes("width:2.5%"),
  "A 5% reduction must not fill the whole track");
assert.ok(api.comparisonBars([{label:"Unchanged",value:100}],100,"kgCO₂e/m²").includes("comparisonNoImprovement"));
assert.ok(api.comparisonBars([{label:"Reduction",value:95}],100,"kgCO₂e/m²").includes("background:#00a76f"));
assert.ok(api.comparisonBars([{label:"Increase",value:105}],100,"kgCO₂e/m²").includes("background:#e5484d"));
assert.ok(api.comparisonBars([{label:"Reduction",value:95}],100,"kgCO₂e/m²")
  .includes('title="comparisonReduction: 5.000 kgCO₂e/m²"'),"Green bars expose the absolute reduction, not only its percentage");
assert.ok(api.comparisonBars([{label:"Negative carbon",value:-15}],-10,"kgCO₂e/m²")
  .includes('title="comparisonReduction: 5.000 kgCO₂e/m²"'),"Signed carbon comparisons preserve the actual reduction");
assert.ok(api.comparisonBars([{label:"Thermal reduction",value:0.2}],0.3,"W/m²K")
  .includes('title="comparisonReduction: 0.100 W/m²K"'),"Thermal bars retain their own units");
assert.equal(api.precise(1.23456),"1.235");
api.state.comparisonMode = "values";
const bars = api.comparisonBars([{label:"Negative",value:-10},{label:"Positive",value:5},{label:"Missing",value:null}],0,"kgCO₂e/m²");
assert.ok(!/NaN|Infinity/.test(bars));
assert.ok(bars.includes("-10.00")&&bars.includes("5.00")&&bars.includes("- kgCO₂e/m²"));
const shareBars = api.comparisonSharePies([metrics],metrics,"combined");
assert.equal((shareBars.match(/Zulu/g)||[]).length,1,"The solution name appears only once for all three shares");
assert.equal((shareBars.match(/<path /g)||[]).length,3);
assert.ok(shareBars.includes("-12.00")&&shareBars.includes("20.80")&&!/NaN|Infinity/.test(shareBars));
api.state.comparisonMode = "percent";
assert.ok(api.comparisonSharePies([metrics],metrics,"combined").includes("0.00%"));
assert.ok(api.comparisonSharePies([metrics],null,"combined").includes("comparisonLayerUnavailable"));
const opaqueOnly = api.catalogueComparisonMetrics(noGlass);
const opaquePie = api.comparisonSharePies([opaqueOnly],opaqueOnly,"combined");
assert.ok(!opaquePie.includes("comparisonLayerUnavailable"),"Absent zero shares do not create misleading unavailable-reference warnings");
assert.ok(api.comparisonSharePies([opaqueOnly],metrics,"combined").includes("-100.00%"),
  "A removed share remains visible when it has a nonzero reference contribution");
api.state.comparisonMode = "values";
const layer = (name,category,mortar,fossil) => ({label:name,layer:"Opaque",category,mortar,fossil,material:{material:name,category,layer:"Opaque"}});
const referenceLayers = {layers:[layer("Panel","Exterior finish",false,100),layer("Cement","Exterior finish",true,20),
  layer("EPS","Insulation",false,10)]};
const optionLayers = {layers:[layer("Lime","Exterior finish",true,10),layer("Panel","Exterior finish",false,80),
  layer("Wood wool","Insulation",false,5)]};
api.state.materials.push(...referenceLayers.layers.map(row=>row.material));
const matched = api.comparisonLayerEntries(optionLayers,referenceLayers,"fossil");
assert.deepEqual(clone(matched.map(row=>row.reference)),[20,100,10],"Category matching reserves exact products and prioritizes mortar pairs");
assert.equal(matched[0].color,matched[1].color,"The same category has the same color regardless of material or layer position");
assert.notEqual(matched[0].color,matched[2].color);
const fallback = api.comparisonLayerEntries({layers:[optionLayers.layers[0]]},{layers:[referenceLayers.layers[0]]},"fossil");
assert.equal(fallback[0].reference,100,"Without another mortar, compare within the category");
assert.equal(api.comparisonLayerEntries(optionLayers,{layers:[]},"fossil")[0].reference,null);
api.state.comparisonMode = "percent";
assert.ok(api.comparisonPie(matched).includes("-50.00%"),"Per-layer labels compare with the matched reference, not the sector distribution");
api.state.comparisonMode = "values";
const numericPie = api.comparisonPie(matched);
assert.ok(numericPie.includes('title="10.000 kgCO₂e/m² · 10.53% comparisonPiePortion"'),
  "Numeric legend hover includes the carbon value and its share of the pie");
const colored = api.comparisonLayerEntries(metrics,null,"fossil");
assert.deepEqual(Array.from(colored, (entry) => entry.color),
  Array.from(metrics.layers, (row) => context.window.calc.categoryColor(row.category)));
assert.equal(new Set(colored.map((entry) => entry.color)).size, colored.length);
const repeatedCategory = { layers: [metrics.layers[0], { ...metrics.layers[0], layer: "Transparent" }] };
assert.equal(new Set(api.comparisonLayerEntries(repeatedCategory,null,"fossil").map((entry) => entry.color)).size, 1);
api.state.catalogue = [{...item,title:'Reference <one> & "two"'},thicker];
api.state.comparisonIds = [item.id,thicker.id];
api.state.comparisonReference = item.id;
api.state.comparisonMetric = "combined";
for (const chart of ["total","thermal","layers","shares"]) {
  const data = api.comparisonChartData(chart,item.id);
  const image = api.comparisonChartSvg(data);
  assert.ok(image.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(!/NaN|Infinity|foreignObject/.test(image),"Standalone images must have finite geometry and no HTML dependencies");
  assert.ok(image.includes('Reference &lt;one&gt; &amp; &quot;two&quot;'),"Image labels must be escaped");
  const [,width,height] = image.match(/width="(\d+)" height="(\d+)"/);
  assert.ok(Number(height)>Number(width),"Downloads use a portrait composition");
  assert.match(image, /font-weight="700"/);
  if (data.kind === "pie") {
    assert.equal((image.match(/data-export-pie-percent=/g) || []).length,data.entries.filter((entry) => entry.value !== 0).length,
      "Absolute pie downloads label every nonzero sector");
    assert.match(image, /font-weight="700">[^<]+<\/tspan><\/text>/,"Legend values are bold inline with their material");
  }
}
assert.ok(!api.comparisonPie([{label:"Screen",value:1}]).includes("data-export-pie-percent"),
  "Export-only labels must not change the on-screen pie");
const percentagePie = {kind:"pie",unit:"kgCO₂e/m²",entries:[
  {label:"Positive",value:65.8},{label:"Negative",value:-34.2},{label:"Zero",value:0},
]};
context.window.i18n.getLang = () => "es";
const localizedPie = api.comparisonChartSvg(percentagePie);
assert.match(localizedPie, /paint-order="stroke">65,8%<\/text>/);
assert.match(localizedPie, /paint-order="stroke">34,2%<\/text>/,
  "Signed contributions use absolute magnitude for the pie's distribution");
assert.equal((localizedPie.match(/data-export-pie-percent=/g) || []).length,2,"Zero sectors have no labels");
const fullPie = api.comparisonChartSvg({...percentagePie,entries:[{label:"Only",value:1}]});
assert.match(fullPie, /paint-order="stroke">100,0%<\/text>/);
const emptyPie = api.comparisonChartSvg({...percentagePie,entries:[{label:"Zero",value:0}]});
assert.ok(!/data-export-pie-percent|NaN|Infinity/.test(emptyPie),"Zero totals have no invalid sector labels");
context.window.i18n.getLang = () => "en";
assert.ok(api.comparisonChartSvg(api.comparisonChartData("layers",item.id)).includes("-12.00"),
  "Signed carbon values must survive image export");
api.state.comparisonMode = "percent";
assert.ok(!api.comparisonChartSvg(api.comparisonChartData("layers",item.id)).includes("data-export-pie-percent"),
  "Relative pie downloads leave all sectors unlabelled");
const exportedBars = api.comparisonChartSvg(api.comparisonChartData("total"));
assert.ok(exportedBars.includes(`${api.comparisonDifference(0.925,12.925).toFixed(2)} %`),
  "Exported percentages use the selected reference, not pie distribution");
assert.ok(api.comparisonChartSvg({...api.comparisonChartData("total"),reference:0}).includes("comparisonReferenceZero"));
assert.throws(()=>api.comparisonChartSvg({kind:"pie",entries:[{value:null}],unit:"kgCO₂e/m²"}),/comparisonMissing/);
assert.equal(Array.from(api.chartTextLines("x".repeat(90),36)).join(""),"x".repeat(90),"Long names must wrap without losing text");
api.state.comparisonMode = "values";
const rows = ["0","1"].map(index=>({dataset:{comparisonIndex:index},highlighted:false,
  classList:{toggle(name,active){ rows[Number(index)].highlighted = active; }}}));
const chart = {querySelectorAll:()=>rows};
const entry = index=>({dataset:{comparisonIndex:index},closest:()=>chart});
const firstEntry = entry("0"), secondEntry = entry("1");
api.onComparisonHover({type:"pointerover",target:{closest:()=>secondEntry}});
assert.deepEqual(rows.map(row=>row.highlighted),[false,true],"A hovered sector highlights only its corresponding material");
api.onComparisonHover({type:"pointerout",target:{closest:()=>secondEntry},relatedTarget:{closest:()=>firstEntry}});
assert.deepEqual(rows.map(row=>row.highlighted),[true,false],"Moving between sectors switches the highlighted material");
api.onComparisonHover({type:"pointerout",target:{closest:()=>firstEntry},relatedTarget:null});
assert.ok(rows.every(row=>!row.highlighted),"Leaving the chart clears the highlight");
const malformed = clone(item);
malformed.rows[0].layer = "Unknown";
assert.equal(api.catalogueComparisonMetrics(malformed).combined,null,"An unknown layer must not become an artificial zero");
api.state.materials = JSON.parse(fs.readFileSync(path.join(root,"data","materials.json"),"utf8")).materials;
const presets = JSON.parse(fs.readFileSync(path.join(root,"data","catalogue.json"),"utf8"));
let compared = 0;
for (const preset of presets) {
  const result = api.catalogueComparisonMetrics(preset);
  api.loadCatalogueSolution(preset);
  const totals = api.grandTotals();
  if (result.fossil != null) {
    close(result.fossil,totals.project.a1a3/totals.project.area);
    compared++;
  }
  if (result.combined != null) close(result.combined,api.combinedProjectGwp(totals.derivedRows)/totals.project.area);
}
assert.ok(compared>0,"Real catalogue solutions must have verifiable calculator parity");
console.log("PASS: normalized fossil/biogenic layer and share comparisons, thermal parity, saved manual sorting, missing/zero/negative values, signed absolute pies and reference percentages.");
