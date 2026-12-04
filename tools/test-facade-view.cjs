const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "facade-view.js"), "utf8");
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,"..","calc.js"),"utf8"),context);
vm.runInContext(source
  .replace("function modelImage(model, pose) {", "function modelImage(model, pose) { return {model, pose}; }\n  function renderModelImage(model, pose) {")
  .replace("window.facadeView = {", "window.facadeView = { camera, view, viewDimensions, buildModel, rotate, boxFaces, insidePolygon, projectionScale, facePartition, orderedFaces, meshHoleAt, meshProjection, faceHoleAt,"), context);
const { viewDimensions, buildModel, rotate, boxFaces, insidePolygon, projectionScale, facePartition, orderedFaces, meshHoleAt, meshProjection, faceHoleAt } = context.window.facadeView;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const layer = (id, type, category, name, thickness = 0.1) => ({
  id, thickness, material: { layer: type, category, material: name },
});
const rows = [
  layer(1, "Opaque", "Interior Finish", "Thin plaster", 0.002),
  layer(2, "Opaque", "Main layer", "Brick block", 0.2),
  layer(3, "Opaque", "Insulation", "Rock wool", 0.1),
  layer(4, "Opaque", "Substructure heavy facade/shading", "Rails", 0.04),
  layer(5, "Transparent", "Glazing", "Glass", 0.028),
  layer(6, "Transparent", "Window frame", "PVC frame", 0.06),
  layer(7, "Shading", "Shading", "Plywood shading", 0.01),
];
const shares = { Opaque: 60, Transparent: 40, Shading: 5 };
const shading = { type: "slats", depth: 0.3, spacing: 0.2, orientation: "horizontal" };
const { camera, view, snapshotCatalogue } = context.window.facadeView;
const initialPose = {...camera}, initialView = {...view};
const customPose = {...camera,yaw:0.41,pitch:-0.35,zoom:1.6,exploded:true};
Object.assign(camera,customPose);
Object.assign(view,{mode:"total",height:4});
const savedView = snapshotCatalogue(rows,shares,shading,24);
const {selected,...savedPose} = customPose;
assert.deepEqual({...savedView.pose},{...savedPose,mode:"total",height:4});
assert.equal(savedView.model.moduleWidth,6);
assert.equal(savedView.model.moduleHeight,4);
assert.ok(savedView.model.entries[1].start > savedView.model.entries[0].end);
context.window.calc.setCategoryPalette({Shading:"12AB34"});
const recolored = snapshotCatalogue(rows,shares,shading,24,savedView.pose);
assert.deepEqual(recolored.pose,savedView.pose);
assert.equal(recolored.model.boxes.find((box)=>box.kind==="slats").color,"#12ab34");
assert.throws(()=>context.window.calc.setCategoryPalette({Shading:"garbage"}),/Invalid HEX color/);
context.window.calc.setCategoryPalette({});
Object.assign(camera,initialPose);
Object.assign(view,initialView);
const perforatedAluminium = {...layer(80,"Shading","Shading","Perforated aluminium",0.002),holesPercent:0};
const intrinsicBefore = JSON.stringify(perforatedAluminium);
const intrinsicModel = buildModel([perforatedAluminium],{Shading:100},{type:"continuous"});
assert.ok(intrinsicModel.boxes.every((box)=>box.perforation?.percent > 0),
  "Factory-perforated aluminium remains visibly perforated with zero additional holes");
assert.equal(JSON.stringify(perforatedAluminium),intrinsicBefore,"Intrinsic holes are visual only and must not change carbon inputs");
const opaquePerforated = buildModel([{...perforatedAluminium,material:{...perforatedAluminium.material,layer:"Opaque",category:"Exterior finish"}}],
  {Opaque:100},{type:"continuous"});
assert.ok(opaquePerforated.boxes.every((box)=>box.perforation?.percent > 0),"The same opaque finish also retains its factory perforation");
const solidModel = buildModel([{...perforatedAluminium,material:{...perforatedAluminium.material,material:"Aluminium sheet"}}],
  {Shading:100},{type:"continuous"});
assert.ok(solidModel.boxes.every((box)=>box.perforation===null),"Other zero-hole materials remain solid");
const additionalHoles = buildModel([{...perforatedAluminium,holesPercent:60}],{Shading:100},{type:"continuous"});
assert.ok(additionalHoles.boxes.every((box)=>box.perforation?.percent===60),"Explicit perforation remains authoritative");
const invalidFactoryHoles = buildModel([{...perforatedAluminium,holesPercent:-1}],{Shading:100},{type:"continuous"});
assert.equal(invalidFactoryHoles.entries[0].status,"invalid-holes","Factory defaults must not conceal invalid inputs");
assert.equal(invalidFactoryHoles.boxes.length,0);
const before = JSON.stringify({ rows, shares, shading });
const model = buildModel(rows, shares, shading);
close(model.moduleArea, 1);
close(model.hole.width * model.hole.height, 0.4);
close(model.hole.x + model.hole.width / 2, 0);
assert.ok(model.hole.y + model.hole.height / 2 > 0, "Sill layout need not center the window vertically");
assert.ok(Math.abs(model.hole.width-model.hole.height)>0.01, "Windows must not default to square openings");
for (const id of [1, 2, 3]) {
  const boxes = model.boxes.filter((box) => box.rowId === id);
  close(boxes.reduce((area, box) => area + box.size[0] * box.size[1], 0), 0.6);
}
const thin = model.entries.find((entry) => entry.id === 1);
close(thin.thickness, 0.002);
assert.ok(thin.visualThickness > thin.thickness);
assert.equal(model.entries.find((entry) => entry.id === 2).kind, "masonry");
const earthFinish = buildModel([layer(90, "Opaque", "Exterior finish", "Compressed earth block")],
  { Opaque: 100 }, { type: "continuous" });
assert.equal(earthFinish.entries[0].kind, "masonry");
assert.equal(earthFinish.entries[0].panelGrid, false, "Earth blocks use masonry joints, not panel joints");
assert.equal(model.entries.find((entry) => entry.id === 3).kind, "insulation");
const glassArea = model.boxes.filter((box) => box.kind === "glass").reduce((area, box) => area + box.size[0] * box.size[1], 0);
const frameArea = model.boxes.filter((box) => box.kind === "frame").reduce((area, box) => area + box.size[0] * box.size[1], 0);
close(frameArea / (glassArea + frameArea), 0.15);
const metalFrameRows = rows.map((row) => row.id === 6 ? { ...row, material: { ...row.material, material: "Steel frame" } } : row);
assert.equal(JSON.stringify(buildModel(metalFrameRows, shares, shading).boxes), JSON.stringify(model.boxes), "Frame material does not change generic frame geometry");
assert.equal(new Set(model.entries.filter((entry) => entry.layer === "Opaque").map((entry) => entry.color)).size, 4);
const manyLayers = buildModel(Array.from({ length: 12 }, (_, i) => layer(i + 20, "Opaque", "Main layer", `Panel ${i}`)), {}, { type: "continuous" });
assert.deepEqual([...new Set(manyLayers.entries.map((entry) => entry.color))], [context.window.calc.categoryColor("Main layer")]);
assert.equal(model.entries.find((entry) => entry.id === 3).color, context.window.calc.categoryColor(" INSULATION "));
assert.equal(JSON.stringify({ rows, shares, shading }), before, "Visual exaggeration must not mutate calculator inputs");

const rails = buildModel([rows[3]], { Opaque: 100, Transparent: 0 }, { type: "continuous" });
assert.equal(rails.boxes.length, 6);
close(rails.boxes[1].center[0] - rails.boxes[0].center[0], 0.6);
assert.ok(rails.boxes.some((box) => box.size[0] === 1));
assert.ok(rails.boxes.some((box) => box.size[1] === 1));
const glassEntry = model.entries.find((entry) => entry.id === 5);
close(model.boxes.find((box) => box.kind === "glass").center[2], (glassEntry.start+glassEntry.end)/2);
const rear = (box) => box.center[2]-box.size[2]/2;
close(Math.min(...model.boxes.filter((box) => box.kind === "substructure").map(rear)), model.entries.find((entry) => entry.id===4).start);
close(Math.min(...model.boxes.filter((box) => box.kind === "slats").map(rear)), model.entries.find((entry) => entry.id===7).start);
const shuffled = [rows[6],rows[3],rows[1],rows[4],rows[2],rows[5]];
for (const exploded of [false,true]) {
  const reordered=buildModel(shuffled,shares,shading,exploded);
  assert.equal(JSON.stringify(reordered.entries.map((entry) => entry.id)),JSON.stringify(shuffled.map((row) => row.id)));
  const sequential = reordered.entries.filter((entry) => entry.layer !== "Transparent");
  for (let i=0; i<sequential.length; i++) {
    const entry=sequential[i];
    if (i) assert.ok(entry.start >= sequential[i-1].end-1e-9);
    for (const box of reordered.boxes.filter((box) => box.rowId===entry.id)) {
      assert.ok(rear(box)>=entry.start-1e-9,"No component may move behind an earlier calculator row");
      assert.ok(box.center[2]+box.size[2]/2<=entry.end+1e-9);
    }
    const windowBoxes=reordered.boxes.filter((box) => ["glass","frame"].includes(box.kind));
    assert.ok(windowBoxes.length>0);
    for (const box of windowBoxes) {
      assert.ok(rear(box)>=reordered.windowBounds.start-1e-9);
      assert.ok(box.center[2]+box.size[2]/2<=reordered.windowBounds.end+1e-9);
      close(box.center[2],reordered.windowBounds.center);
    }
  }
  const windowBetweenWall = [rows[0],rows[4],rows[5],rows[1],rows[2]];
  const embedded=buildModel(windowBetweenWall,shares,{type:"continuous"});
  const wallOnly=buildModel(windowBetweenWall.filter((row) => row.material.layer==="Opaque"),shares,{type:"continuous"});
  const wallPositions = (model) => JSON.stringify(model.entries.filter((entry) => entry.layer==="Opaque")
    .map(({id,start,end}) => ({id,start,end})));
  assert.equal(wallPositions(embedded),wallPositions(wallOnly),"Window rows must not create a slot between opaque layers");
  close(embedded.windowBounds.center,wallOnly.entries.at(-1).end/2);
  const thinWall = buildModel([rows[0],rows[4],rows[5]],shares,{type:"continuous"});
  for (const box of thinWall.boxes.filter((box) => ["glass","frame"].includes(box.kind))) {
    assert.ok(rear(box)>=-1e-9);
    assert.ok(box.center[2]+box.size[2]/2<=thinWall.windowBounds.end+1e-9,
      "Even an exaggerated thin wall must completely enclose the window depth");
  }
}
const exploded = buildModel(rows, shares, shading, true);
assert.ok(exploded.boxes.find((box) => box.rowId === 3).center[2] > model.boxes.find((box) => box.rowId === 3).center[2]);
assert.equal(JSON.stringify(exploded.hole), JSON.stringify(model.hole));

const horizontal = model.boxes.filter((box) => box.kind === "slats");
const vertical = buildModel(rows, shares, { ...shading, orientation: "vertical" }).boxes.filter((box) => box.kind === "slats");
assert.equal(horizontal.length, 6);
assert.equal(vertical.length, horizontal.length);
for (let i = 0; i < horizontal.length; i++) {
  close(horizontal[i].size[0], vertical[i].size[1]);
  close(horizontal[i].size[1], vertical[i].size[0]);
  close(horizontal[i].size[2], 0.3);
  close(horizontal[i].size[2], vertical[i].size[2]);
}
assert.equal(JSON.stringify(buildModel(rows, { ...shares, Shading: 100 }, shading).boxes), JSON.stringify(model.boxes));
const invalid = buildModel(rows, shares, { type: "slats", depth: null, spacing: 0.2 });
assert.ok(!invalid.boxes.some((box) => box.kind === "slats"));
assert.equal(invalid.entries.at(-1).status, "missing-geometry");
const continuous = buildModel(rows, shares, { type: "continuous" });
const areaFor = (model, id) => model.boxes.filter((box) => box.rowId === id).reduce((area, box) => area+box.size[0]*box.size[1], 0);
close(areaFor(continuous, 7), 0.05);
const perforated = rows.map((row) => row.id === 7 ? { ...row, holesPercent: 30 } : row);
for (const percentage of [0, 25, 60, 100]) {
  const covered = buildModel(perforated, { ...shares, Shading: percentage }, { type:"continuous" });
  close(areaFor(covered, 7), percentage/100);
  for (const box of covered.boxes.filter((box) => box.rowId===7)) {
    const mesh=box.perforation;
    assert.equal(mesh.percent,30);
    close(Math.PI*mesh.radius**2/(mesh.pitch**2*Math.sqrt(3)/2),0.3);
    assert.ok(1/mesh.pitch**2>800,"Use many small holes rather than a few large openings");
    assert.equal(meshHoleAt(mesh,0,0),true);
    assert.equal(meshHoleAt(mesh,mesh.radius*1.01,0),false);
    assert.equal(meshHoleAt(mesh,mesh.pitch/2,mesh.pitch*Math.sqrt(3)/2),true);
    const face=boxFaces(box)[0], project=([x,y])=>[x*100,y*100];
    const withBasis={...face,meshBasis:meshProjection(face,project)};
    assert.equal(faceHoleAt(withBasis,[0,0]),true,"Picking must pass through round holes");
    assert.equal(faceHoleAt(withBasis,[mesh.pitch*50,0]),false);
  }
}
for (const percentage of [100,80,60]) {
  const covered = buildModel(rows, { ...shares, Shading: percentage }, { type:"continuous" });
  const outsideArea = covered.boxes.filter((box) => box.rowId === 7).reduce((area, box) => {
    const x = Math.max(box.center[0]-box.size[0]/2, model.hole.x);
    const y = Math.max(box.center[1]-box.size[1]/2, model.hole.y);
    const w = Math.max(0, Math.min(box.center[0]+box.size[0]/2,model.hole.x+model.hole.width)-x);
    const h = Math.max(0, Math.min(box.center[1]+box.size[1]/2,model.hole.y+model.hole.height)-y);
    return area + box.size[0]*box.size[1]-w*h;
  },0);
  close(outsideArea,0.6,"Coverage is removed over the window before the surrounding wall");
}
const emptyShade = buildModel([{ ...rows[6], holesPercent:100 }], { Shading:100 }, { type:"continuous" });
assert.equal(emptyShade.boxes.length,0);
const shadeSupport = layer(15,"Shading","Substructure light shading","Shading rails",0.06);
const withSupport = [...rows.slice(0,-1),shadeSupport,rows[6]];
const supportBoxes = (model) => model.boxes.filter((box) => box.rowId === shadeSupport.id);
const boxEdge = (box, axis, sign) => box.center[axis]+sign*box.size[axis]/2;
const continuousSettings = {type:"continuous"};
const sampleFrame = supportBoxes(buildModel(withSupport,{...shares,Shading:100},continuousSettings));
assert.equal(sampleFrame.length,4,"The sample has only a perimeter frame");
for (const axis of [0,1]) {
  const rails = sampleFrame.filter((box) => box.size[axis] < box.size[1-axis]);
  close(Math.min(...rails.map((box) => boxEdge(box,axis,-1))),-0.5);
  close(Math.max(...rails.map((box) => boxEdge(box,axis,1))),0.5);
  rails.forEach((box) => close(box.size[1-axis],1));
}
const fullSize = {width:20/3,height:2.7};
const fullGrid = supportBoxes(buildModel(withSupport,{...shares,Shading:100},continuousSettings,false,fullSize));
for (const [axis,length] of Object.values(fullSize).entries()) {
  const rails = fullGrid.filter((box) => box.size[axis] < box.size[1-axis]);
  close(boxEdge(rails[0],axis,-1),-length/2);
  close(boxEdge(rails.at(-1),axis,1),length/2);
  const spacing = rails[1].center[axis]-rails[0].center[axis];
  assert.ok(spacing >= 0.8 && spacing <= 1.2);
  rails.slice(1).forEach((box,index) => close(box.center[axis]-rails[index].center[axis],spacing));
}
const partialModel = buildModel(withSupport,{...shares,Shading:80},continuousSettings,false,fullSize);
const panels = partialModel.boxes.filter((box) => box.rowId === 7);
assert.ok(supportBoxes(partialModel).length > 0);
for (const rail of supportBoxes(partialModel)) {
  const covered = panels.reduce((area,panel) => area+[0,1].reduce((overlap,axis) => overlap * Math.max(0,
    Math.min(boxEdge(rail,axis,1),boxEdge(panel,axis,1)) -
    Math.max(boxEdge(rail,axis,-1),boxEdge(panel,axis,-1))),1),0);
  close(covered,rail.size[0]*rail.size[1]);
}
assert.equal(supportBoxes(buildModel(withSupport,{...shares,Shading:0},continuousSettings)).length,0);
for (const dimensions of [{width:1,height:1},fullSize]) {
  for (const orientation of ["horizontal","vertical"]) {
    const settings = {...shading,orientation,angle:20};
    const slatted = buildModel([shadeSupport,rows[6]],shares,settings,false,dimensions);
    const blades = slatted.boxes.filter((box) => box.kind === "slats");
    const rails = supportBoxes(slatted);
    const axis = orientation === "vertical" ? 0 : 1;
    assert.equal(rails.length,blades.length);
    rails.forEach((rail,index) => {
      close(rail.center[axis],blades[index].center[axis]);
      close(rail.size[1-axis],blades[index].size[1-axis]);
    });
    const mixed = buildModel(withSupport,shares,settings,false,dimensions);
    const framing = supportBoxes(mixed);
    assert.ok(framing.length > rails.length,"An opaque wall adds perimeter supports");
    const otherAxis = 1-axis;
    for (const sign of [-1,1]) {
      const span = otherAxis === 0 ? dimensions.width : dimensions.height;
      assert.ok(framing.some((rail) => Math.abs(boxEdge(rail,otherAxis,sign)-sign*span/2)<1e-9 &&
        rail.size[axis] > rail.size[otherAxis]), "The added perpendicular profiles reach both opaque edges");
    }
  }
}
const oversized = {type:"slats",depthMode:"real",orientation:"both",
  horizontal:{depth:1.2,spacing:0.8,angle:0},vertical:{depth:0.6,spacing:1,angle:30}};
const shadeOnly = [layer(16,"Shading","Shading","Thick blades",0.06)];
const unitSize = {width:1,height:1};
const initialSlatGeometry = JSON.stringify(oversized);
const sampleSlats = buildModel(shadeOnly,{},oversized,false,unitSize);
const fullSlats = buildModel(shadeOnly,{},oversized,false,unitSize,false);
assert.equal(sampleSlats.boxes.length,fullSlats.boxes.length);
sampleSlats.boxes.forEach((box,index) => {
  const full = fullSlats.boxes[index];
  assert.deepEqual(box.rotation,full.rotation);
  close(box.size[2]/full.size[2],0.35/1.2);
  close(box.size[1-box.rotation.axis]/full.size[1-box.rotation.axis],0.35/1.2);
  close(box.size[box.rotation.axis],full.size[box.rotation.axis]);
});
assert.equal(JSON.stringify(oversized),initialSlatGeometry,"Sample scaling is never applied to calculator dimensions");
const noFrame = buildModel([rows[4]], { Transparent: 100 }, { type: "continuous" });
close(noFrame.hole.width * noFrame.hole.height, 1);
close(noFrame.boxes.filter((box) => box.kind === "frame").reduce((area, box) => area + box.size[0] * box.size[1], 0), 0.15);
const curtainRows = [rows[4], layer(12,"Transparent","Curtain wall system","Curtain wall",0.1)];
assert.equal(buildModel(curtainRows,{Transparent:100},{type:"continuous"}).moduleArea,1,
  "The sample must stay 1 × 1 m even for curtain walls");
const curtain = buildModel(curtainRows, { Transparent:100 }, { type:"continuous" },false,{width:3,height:3});
const renamedCurtainRows = [curtainRows[0], {...curtainRows[1], material:{
  ...curtainRows[1].material, category:"Curtain wall moullions and transoms",
}}];
assert.deepEqual(buildModel(renamedCurtainRows,{Transparent:100},{type:"continuous"},false,{width:3,height:3}),curtain);
assert.equal(curtain.moduleSize,3);
assert.equal(curtain.windowBounds,null,"Curtain walls retain their separate structural layout");
close(curtain.moduleArea,9);
close(curtain.hole.width*curtain.hole.height,9);
assert.equal(curtain.boxes.filter((box) => box.kind === "glass").length,4);
assert.ok(curtain.boxes.some((box) => box.kind === "bracket"));
const mullions = curtain.boxes.filter((box) => box.kind === "mullion");
close(mullions[1].center[0]-mullions[0].center[0],1.5);
assert.equal(buildModel([rows[3]],{},shading).moduleSize,1,"Ordinary substructures must not select the curtain-wall module");
const mixedCurtain=buildModel([...rows,layer(12,"Transparent","Curtain wall system","Curtain wall",0.1)],shares,shading,false,{width:3,height:3});
close(mixedCurtain.moduleArea,9);
close(mixedCurtain.hole.width*mixedCurtain.hole.height,3.6);
close(projectionScale(300,420,[-2,-2,0],[2,2,0.6],1), projectionScale(300,420,[-2,-2,0],[2,2,0.6],2)/2);
assert.equal(buildModel([], {}, { type: "continuous" }).boxes.length, 0);
const unknown = buildModel([layer(10, "Opaque", "Treatment", "Unknown", null)], {}, { type: "continuous" });
assert.equal(unknown.entries[0].thickness, null);
assert.ok(unknown.boxes[0].size[2] > 0);
const gapLayer = layer(11, "Opaque", "Air gap", "Ventilated air gap", null);
gapLayer.material.thermalRole = "ventilated-air-gap";
const gapModel = buildModel([rows[0], gapLayer, rows[1]], {}, { type: "continuous" });
assert.equal(gapModel.entries[1].kind, "gap");
assert.ok(!gapModel.boxes.some((box) => box.rowId === 11));
assert.ok(gapModel.boxes.some((box) => box.rowId === 2), "The visual model shows exterior layers even if thermal calculation excludes them");
const tinySpacing = buildModel([rows[6]], {}, { ...shading, spacing: 0.0001 });
assert.equal(tinySpacing.boxes.length, 64, "Tiny spacing must not create unbounded rendering work");
const crossedSettings = { type:"slats",orientation:"both",
  horizontal:{depth:0.2,spacing:0.2,angle:45},vertical:{depth:0.15,spacing:0.25,angle:-30} };
const crossed = buildModel([rows[6]],{},crossedSettings);
assert.equal(crossed.entries[0].slatCount,11);
assert.equal(crossed.boxes.filter((box) => box.rotation.axis===0).length,6);
assert.equal(crossed.boxes.filter((box) => box.rotation.axis===1).length,5);
for (const exploded of [false,true]) {
  const lattice = buildModel([rows[1],rows[6]],{}, {...crossedSettings,
    horizontal:{depth:0.2,spacing:0.2,angle:0},vertical:{depth:0.2,spacing:0.25,angle:0}},exploded);
  const blades = lattice.boxes.filter((box)=>box.kind==="slats");
  assert.equal(new Set(blades.map((box)=>box.center[2])).size,1,
    "Both blade directions must interlock in one depth band, including exploded view");
  close(lattice.entries[1].end-lattice.entries[1].start,0.2);
}
for (const dimensions of [viewDimensions(24,4),viewDimensions(24,8)]) {
  const full = buildModel(rows,shares,crossedSettings,false,dimensions);
  close(full.moduleArea,24);
  close(full.moduleWidth,24/dimensions.height);
  close(full.moduleHeight,dimensions.height);
  close(full.openings.reduce((area,hole) => area+hole.width*hole.height,0),24*0.4);
  assert.ok(full.hole.width<=dimensions.width+1e-9 && full.hole.height<=dimensions.height+1e-9);
  const verticalCount=Math.ceil(dimensions.width/crossedSettings.vertical.spacing-1e-9)+1;
  const horizontalCount=Math.ceil(dimensions.height/crossedSettings.horizontal.spacing-1e-9)+1;
  assert.equal(full.boxes.filter((box)=>box.kind==="slats"&&box.rotation.axis===1).length,verticalCount);
  assert.equal(full.boxes.filter((box)=>box.kind==="slats"&&box.rotation.axis===0).length,horizontalCount);
}
for (const area of [0,-1,null,NaN,Infinity]) assert.equal(viewDimensions(area,3),null);
for (const height of [0,-1,null,NaN,Infinity]) assert.equal(viewDimensions(24,height),null);
close(crossed.boxes[0].size[2],0.2/Math.cos(Math.PI/4));
assert.ok(boxFaces(crossed.boxes[0]).some((face) => Math.abs(face.normal[1])>0.1 && Math.abs(face.normal[2])>0.1),
  "Slat geometry, not only its label, must rotate");
const crossedTree=facePartition(crossed.boxes.flatMap(boxFaces));
assert.ok(orderedFaces(crossedTree,[0.2,0.3,1]).every((face) => face.vertices.every((v) => v.every(Number.isFinite))));
for (const box of crossed.boxes) for (const face of boxFaces(box)) for (const vertex of face.vertices) {
  assert.ok(vertex[2] >= crossed.entries[0].start-1e-9 && vertex[2] <= crossed.entries[0].end+1e-9,
    "Rotated blades must remain inside their layer's actual depth bounds");
  close(face.normal.reduce((sum,value)=>sum+value*value,0),1);
}
const rotatedMesh=buildModel([{...rows[6],holesPercent:30}],{},crossedSettings);
const broadFace=boxFaces(rotatedMesh.boxes[0]).find((face)=>face.localNormal[1]===1);
const projectSlat=(v)=>rotate(v,-0.6,0.2).slice(0,2);
const meshBasis=meshProjection(broadFace,projectSlat);
assert.ok(meshBasis);
broadFace.meshBasis=meshBasis;
const localZ=projectSlat([0,-Math.sin(Math.PI/4),Math.cos(Math.PI/4)]);
close(meshBasis.v[0],localZ[0]); close(meshBasis.v[1],localZ[1]);
const pitch=broadFace.box.perforation.pitch, row=Math.round(broadFace.box.center[2]/(pitch*Math.sqrt(3)/2));
const u=row%2 ? pitch/2 : 0, v=row*pitch*Math.sqrt(3)/2;
const holePoint=meshBasis.origin.map((value,axis)=>value+meshBasis.u[axis]*u+meshBasis.v[axis]*v);
assert.ok(insidePolygon(holePoint,broadFace.vertices.map(projectSlat)));
assert.equal(faceHoleAt(broadFace,holePoint),true,"Picking must pass through round holes on rotated broad faces");
assert.equal(buildModel([rows[6]],{}, {...shading,angle:90}).entries[0].status,"missing-geometry");
const boundarySlats=buildModel([rows[6]],{}, {type:"slats",depthMode:"real",orientation:"horizontal",depth:0.2,spacing:4,angle:0},false,{width:3,height:4});
assert.equal(boundarySlats.boxes.length,2, "Include both edges when spacing equals façade height");
close(boundarySlats.boxes[0].center[1]-boundarySlats.boxes[0].size[1]/2,-2);
for (const orientation of ["horizontal", "vertical"]) for (const [spacing, expected] of [[3,2],[1.5,3],[1.4,4]]) {
  const edgeModel = buildModel([rows[6]], {}, { ...shading, orientation, spacing }, false, { width:3, height:3 });
  assert.equal(edgeModel.entries[0].slatCount, expected);
  const axis = orientation === "vertical" ? 0 : 1;
  close(edgeModel.boxes[0].center[axis] - edgeModel.boxes[0].size[axis]/2, -1.5);
  close(edgeModel.boxes.at(-1).center[axis] + edgeModel.boxes.at(-1).size[axis]/2, 1.5);
}
for(const angle of [-90,0,90]) {
  const endRotation=buildModel([rows[6]],{}, {...shading,depthMode:"real",angle});
  assert.equal(endRotation.entries[0].status,"shown");
  assert.ok(endRotation.boxes.flatMap(boxFaces).every(face=>face.vertices.every(v=>v.every(Number.isFinite))));
  close(endRotation.boxes[0].size[2],0.3);
}
const ceramicLayer={...rows[6],holesPercent:40,material:{...rows[6].material,material:"Ceramic lattice",materialType:"Ceramic lattice"}};
for(const settings of [{type:"continuous"},{...shading,depthMode:"real",angle:30}]) {
  const ceramic=buildModel([ceramicLayer],{Shading:100},settings);
  const mesh=ceramic.boxes[0].perforation;
  assert.equal(mesh.shape,"rectangular");
  assert.equal(meshHoleAt(mesh,0,0),true);
  assert.equal(meshHoleAt(mesh,mesh.pitch*0.49,0),false);
  const thicker=buildModel([{...ceramicLayer,thickness:0.2}],{Shading:100},settings);
  const thicknessAxis=settings.type==="slats"?1:2;
  assert.ok(thicker.boxes[0].size[thicknessAxis]>ceramic.boxes[0].size[thicknessAxis]);
}
const thinShade=buildModel([{...rows[6],thickness:0.004}],{Shading:100},{type:"continuous"});
const doubleShade=buildModel([{...rows[6],thickness:0.008}],{Shading:100},{type:"continuous"});
assert.ok(doubleShade.boxes[0].size[2]>thinShade.boxes[0].size[2],"Even very thin shading thickness edits must be visible");
for (const box of model.boxes) {
  assert.ok(box.size.every((value) => Number.isFinite(value) && value > 0));
  assert.equal(boxFaces(box).length, 6);
  for (const face of boxFaces(box)) {
    for (const point of face.vertices) assert.ok(rotate(point, 0.4, 0.3).every(Number.isFinite));
  }
  for (const fraction of [0.2,0.4,0.7]) {
    const repeated = buildModel(rows,{...shares,Transparent:fraction*100}, {type:"continuous"},false,{width:8,height:3});
    assert.ok(repeated.openings.length > 1, "Large façades use repeated openings");
    assert.ok(repeated.openings.every((hole) => hole.width===1), "Use 1 m window widths when feasible");
    close(repeated.openings.reduce((area,hole) => area+hole.width*hole.height,0),24*fraction);
    close(areaFor(repeated,2),24*(1-fraction));
  }
  for (const angle of [-90,-45,0,45,90]) {
    const bounded = buildModel([rows[6]],{}, {type:"slats",depthMode:"real",orientation:"both",
      horizontal:{depth:0.5,spacing:0.2,angle},vertical:{depth:0.6,spacing:0.3,angle}},false,{width:2,height:3});
    assert.equal(new Set(bounded.boxes.map((box)=>`${box.rotation.axis}:${box.center.join(",")}`)).size,bounded.boxes.length,
      "Edge clipping must not pile repeated blades at the perimeter");
    for (const box of bounded.boxes) for (const face of boxFaces(box)) for (const [x,y] of face.vertices) {
      assert.ok(x>=-1-1e-9 && x<=1+1e-9 && y>=-1.5-1e-9 && y<=1.5+1e-9,
        "Rotated slat faces must be clipped to the façade perimeter");
    }
  }
  const panelFinish = layer(901,"Opaque","Exterior finish","Ceramic panel",0.018);
  const panelled = buildModel([panelFinish],{Opaque:100},{type:"continuous"});
  assert.ok(panelled.boxes.every((box) => box.panelGrid));
  const renderFinish = {...panelFinish,material:{...panelFinish.material,material:"Cement",materialType:"Mortar/render"}};
  assert.ok(buildModel([renderFinish],{Opaque:100},{type:"continuous"}).boxes.every((box) => !box.panelGrid));
}
assert.equal(insidePolygon([0.5, 0.5], [[0,0],[1,0],[1,1],[0,1]]), true);
assert.equal(insidePolygon([2, 2], [[0,0],[1,0],[1,1],[0,1]]), false);
const overlapModel = buildModel(perforated, {...shares,Shading:100}, {type:"continuous"});
for (const tree of [facePartition(overlapModel.boxes.flatMap(boxFaces)),crossedTree]) {
for (const [yaw,pitch] of [[-0.65,0.28],[0,0],[0.8,-0.4],[2.5,0.6]]) {
  const direction = [0,1,2].map((axis) => rotate([0,1,2].map((i) => i===axis ? 1:0),yaw,pitch)[2]);
  const faces = orderedFaces(tree,direction).map((face) => ({
    vertices:face.vertices.map((v) => rotate(v,yaw,pitch)), normal:rotate(face.normal,yaw,pitch),
  })).filter((face) => face.normal[2]>0.001);
  for (let x=-1.9; x<2; x+=0.19) for (let y=-1.8; y<2; y+=0.21) {
    const depths=faces.filter((face) => insidePolygon([x,y],face.vertices)).map((face) => {
      const n=face.normal,v=face.vertices[0];
      return (n.reduce((sum,value,axis) => sum+value*v[axis],0)-n[0]*x-n[1]*y)/n[2];
    });
    if (depths.length) close(depths.at(-1),Math.max(...depths));
  }
  }
}
console.log("PASS: fixed 1 m² samples, rectangular total-area views, interlocked slat arrays, calculator-order geometry, circular mesh/picking, embedded windows, rail grids and rotated-surface occlusion.");
