const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname,"..");
const context = {window:{}, localStorage:{getItem:()=>null,setItem(){}}, document:{documentElement:{}}};
vm.createContext(context);
for (const file of ["i18n.js","data-i18n.js"]) vm.runInContext(fs.readFileSync(path.join(root,file),"utf8").replace(
  "global.i18n = { t, getLang, setLang };","global.i18n = { t, getLang, setLang, dictionaries: DICT };"),context);
const i18n = context.window.i18n;
assert.equal(context.document.documentElement.lang,"en");
assert.deepEqual(Object.keys(i18n.dictionaries.en).sort(),Object.keys(i18n.dictionaries.es).sort(),
  "Every interface label must exist in both languages");
const materials = JSON.parse(fs.readFileSync(path.join(root,"data","materials.json"),"utf8")).materials;
const before = JSON.stringify(materials);
i18n.setLang("es");
assert.equal(i18n.data("Aluminium sheet recycled"),"Chapa de aluminio reciclado");
assert.equal(i18n.data("Interior Finish"),"Acabado interior");
assert.equal(i18n.data("Very high"),"Muy alto");
assert.equal(i18n.data("Medum"),"Medio");
assert.equal(i18n.data("The Netherlands"),"Países Bajos");
const catalogue = JSON.parse(fs.readFileSync(path.join(root,"data","catalogue.json"),"utf8"));
for (const item of catalogue) assert.ok(!/\b(?:curtain|wall|recycled|wooden|timber|precast|mortar|wool)\b/i.test(i18n.data(item.title)),
  `Untranslated catalogue title: ${item.title}`);
assert.equal(i18n.data("Service life  (copilot)"),"Vida útil (Copilot)");
for (const field of ["comments","materialDetails","relevantInfo"]) {
  for (const material of materials.filter((m) => m[field])) {
    const text = i18n.data(material[field]);
    assert.ok(!/\b(?:Service life|This dataset|for comparable products|Default thickness|Use conversion|The panels|The products|consists of)\b/i.test(text),
      `${material.materialId}: untranslated ${field}: ${text}`);
  }
}
assert.equal(i18n.data("Acurock 231 (ROCKWOOL A/S)"),"Acurock 231 (ROCKWOOL A/S)");
assert.equal(i18n.data("EPD-IES-0028166_001"),"EPD-IES-0028166_001");
i18n.setLang("en");
const cotton = materials.find((m)=>m.materialId==="O_I_06");
assert.ok(i18n.data(cotton.materialDetails).startsWith("Recycled cotton thermal and acoustic insulation"));
assert.equal(i18n.data("Chapa de aluminio reciclado"),"Aluminium sheet recycled");
assert.equal(i18n.data("No warnings"),"No warnings");
assert.equal(JSON.stringify(materials),before,"Translation must not mutate identities or source values");
const textNode = {nodeValue:"Cement",parentElement:{closest:()=>null,hasAttribute:()=>false}};
context.document.body = {};
context.document.createTreeWalker = () => {
  let visited = false;
  return {nextNode(){if(visited)return null; visited=true; return textNode;}};
};
context.NodeFilter = {SHOW_TEXT:4};
context.MutationObserver = class {disconnect(){} observe(){}};
i18n.setLang("es");
vm.runInContext(fs.readFileSync(path.join(root,"data-i18n.js"),"utf8"),context);
assert.equal(textNode.nodeValue,"Cemento");
assert.equal(textNode.parentElement.title,undefined,"Spanish text must not introduce an English source-language tooltip");
i18n.setLang("en");
assert.equal(textNode.nodeValue,"Cement","Live translation restores the opposite language");
assert.equal(textNode.parentElement.title,undefined);
const restored = {window:{},localStorage:{getItem:()=>"es"},document:{documentElement:{}}};
vm.createContext(restored);
vm.runInContext(fs.readFileSync(path.join(root,"i18n.js"),"utf8"),restored);
assert.equal(restored.document.documentElement.lang,"es","Reloading honors the saved document language");
assert.equal(restored.window.i18n.t("comparisonReduction"),"Reducción");
console.log("PASS: bilingual generic data/prose, mixed-language source, rank normalization, units/EPD/brand preservation and immutable originals.");
