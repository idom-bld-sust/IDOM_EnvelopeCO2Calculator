(function () {
  const finitePositive = (value) => Number.isFinite(value) && value > 0;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const MIN_THICKNESS = 0.018;
  const SAMPLE_SLAT_DEPTH_RATIO = 0.35;
  const FRAME_SHARE = 0.15;
  let api, mounted = null;
  const camera = { yaw: -0.65, pitch: 0.28, zoom: 1, exploded: false, selected: null };
  const view = { mode: "unit", height: 3 };

  function viewDimensions(area, height) {
    const width = area / height;
    return finitePositive(area) && finitePositive(height) && finitePositive(width)
      ? { width, height } : null;
  }

  function openingRectangle(fraction, moduleWidth, moduleHeight = moduleWidth) {
    if (!finitePositive(fraction)) return null;
    const area = Math.min(1, fraction) * moduleWidth * moduleHeight;
    const width = clamp(Math.sqrt(area * 1.2), area/moduleHeight, moduleWidth);
    const height = area / width;
    return { x: -width / 2, y: -height / 2, width, height };
  }

  function panelRectangles(hole, bounds) {
    if (!hole) return [{ ...bounds }];
    return [
      { x: bounds.x, y: bounds.y, width: hole.x - bounds.x, height: bounds.height },
      { x: hole.x + hole.width, y: bounds.y, width: bounds.x + bounds.width - hole.x - hole.width, height: bounds.height },
      { x: hole.x, y: bounds.y, width: hole.width, height: hole.y - bounds.y },
      { x: hole.x, y: hole.y + hole.height, width: hole.width, height: bounds.y + bounds.height - hole.y - hole.height },
    ].filter((rect) => rect.width > 1e-8 && rect.height > 1e-8);
  }

  function windowLayout(fraction, width, height, countHint) {
    if (!(fraction > 0)) return [];
    if (fraction >= 1) return [{ x:-width/2, y:-height/2, width, height }];
    const area = fraction * width * height;
    const choices = [];
    for (let count = 1; count <= Math.min(24, Math.floor(width)); count++) {
      const h = area / count;
      if (h >= 0.5 && h <= height * 0.95) choices.push({ count, h });
    }
    choices.sort((a,b) => (countHint ? Math.abs(a.count-countHint)-Math.abs(b.count-countHint) : 0) ||
      (Math.abs(a.h-1.5)+((width-a.count)/(a.count+1)<0.1 ? 2 : 0))-
      (Math.abs(b.h-1.5)+((width-b.count)/(b.count+1)<0.1 ? 2 : 0)));
    const count = choices[0]?.count || 1;
    const w = choices.length ? 1 : Math.min(width, Math.max(area/height, Math.sqrt(area/1.5)));
    const h = area / (count*w);
    const spacing = (width-count*w)/(count+1);
    const sill = (height-h)*0.65;
    return Array.from({length:count}, (_,i) => ({
      x:-width/2+spacing+i*(w+spacing), y:-height/2+sill, width:w, height:h,
    }));
  }

  function panelsAround(openings, bounds) {
    return openings.reduce((rects, hole) => rects.flatMap((rect) => {
      const overlap = intersection(rect,hole);
      return overlap ? panelRectangles(overlap,rect) : [rect];
    }), [bounds]);
  }

  function intersection(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const width = Math.min(a.x + a.width, b.x + b.width) - x;
    const height = Math.min(a.y + a.height, b.y + b.height) - y;
    return width > 1e-8 && height > 1e-8 ? { x, y, width, height } : null;
  }

  function meshPerforation(percent, moduleSize, axes = [0,1], shape = "circular") {
    if (percent <= 0 || percent >= 100) return null;
    const pitch = moduleSize / (shape === "rectangular" ? 8 : 30);
    // Circular holes retain narrow ligaments at very high porosities; the view is schematic.
    return { percent, pitch, shape, radius: pitch * Math.min(0.49, Math.sqrt(percent / 100 * Math.sqrt(3) / (2*Math.PI))), axes };
  }

  function meshHoleAt(mesh, u, v) {
    const rowHeight = mesh.pitch*(mesh.shape === "rectangular" ? 0.5 : Math.sqrt(3)/2);
    const row = Math.round(v / rowHeight);
    const offset = (row % 2) * mesh.pitch/2;
    const column = Math.round((u-offset)/mesh.pitch);
    if (mesh.shape === "rectangular") {
      const factor = Math.min(0.98,Math.sqrt(mesh.percent/100));
      return Math.abs(u-column*mesh.pitch-offset) < mesh.pitch*factor/2 && Math.abs(v-row*rowHeight) < rowHeight*factor/2;
    }
    return Math.hypot(u-column*mesh.pitch-offset, v-row*rowHeight) < mesh.radius;
  }

  function meshProjection(face, project) {
    const mesh = face.box.perforation;
    if (!mesh) return null;
    const [u,v] = mesh.axes, normal = 3-u-v;
    if (face.localNormal[normal] === 0) return null;
    const origin = [0,0,0];
    origin[normal] = face.localNormal[normal]*face.box.size[normal]/2;
    origin[u] = -face.box.center[u]; origin[v] = -face.box.center[v];
    const pointU = [...origin], pointV = [...origin];
    pointU[u]+=1; pointV[v]+=1;
    const start=project(boxPoint(face.box,origin)), endU=project(boxPoint(face.box,pointU)), endV=project(boxPoint(face.box,pointV));
    return { origin:start, u:endU.map((value,i) => value-start[i]), v:endV.map((value,i) => value-start[i]) };
  }

  function faceHoleAt(face, point) {
    const basis = face.meshBasis;
    if (!basis) return false;
    const [a,b]=basis.u, [c,d]=basis.v, determinant=a*d-b*c;
    if (Math.abs(determinant)<1e-10) return false;
    const x=point[0]-basis.origin[0], y=point[1]-basis.origin[1];
    return meshHoleAt(face.box.perforation,(d*x-c*y)/determinant,(a*y-b*x)/determinant);
  }

  function meshPattern(mesh, color, scene) {
    const key = `${mesh.shape}:${mesh.percent}:${color}`;
    if (scene.patterns.has(key)) return scene.patterns.get(key);
    const tile=document.createElement("canvas");
    tile.width=96; tile.height=mesh.shape === "rectangular" ? 96 : Math.round(96*Math.sqrt(3));
    const ctx=tile.getContext("2d");
    ctx.fillStyle=color;
    ctx.fillRect(0,0,tile.width,tile.height);
    ctx.globalCompositeOperation="destination-out";
    for (const [x,y] of [[0,0],[1,0],[0.5,0.5],[0,1],[1,1]]) {
      if (mesh.shape === "rectangular") {
        const factor = Math.min(0.98,Math.sqrt(mesh.percent/100));
        const width=tile.width*factor, height=tile.height*factor/2;
        ctx.clearRect(x*tile.width-width/2,y*tile.height-height/2,width,height);
        continue;
      }
      ctx.beginPath();
      ctx.arc(x*tile.width,y*tile.height,mesh.radius/mesh.pitch*tile.width,0,Math.PI*2);
      ctx.fill();
    }
    const pattern=scene.ctx.createPattern(tile,"repeat");
    scene.patterns.set(key,pattern);
    return pattern;
  }

  function frameParts(rect) {
    const scale = Math.sqrt(1 - FRAME_SHARE);
    const inner = { x: rect.x + rect.width * (1-scale)/2, y: rect.y + rect.height * (1-scale)/2,
      width: rect.width * scale, height: rect.height * scale };
    return { inner, rails: panelRectangles(inner, rect) };
  }

  function gridPositions(start, end, spacing) {
    const positions = [];
    spacing = Math.max(spacing,(end-start)/32);
    for (let p = start + 0.015; p < end - 0.015; p += spacing) positions.push(p);
    positions.push(end - 0.015);
    return positions;
  }

  function shadingGrid(bounds, openings, perimeterOnly = false) {
    const { x, y, width, height } = bounds;
    const offsets = (length, rail) => {
      const bays = perimeterOnly ? 1 : clamp(Math.round(length), 1, 32);
      return Array.from({ length:bays+1 }, (_,index) => (length-rail)*index/bays);
    };
    const w = Math.min(0.03,width/2), h = Math.min(0.03,height/2);
    const vertical = offsets(width,w).map((offset) => ({ x:x+offset, y, width:w, height }));
    const horizontal = offsets(height,h).map((offset) => ({ x, y:y+offset, width, height:h }));
    for (const hole of openings) {
      for (const x of [hole.x-w,hole.x+hole.width]) {
        vertical.push({ x, y:hole.y-h, width:w, height:hole.height+2*h });
      }
      for (const y of [hole.y-h,hole.y+hole.height]) {
        horizontal.push({ x:hole.x-w, y, width:hole.width+2*w, height:h });
      }
    }
    return [vertical,horizontal];
  }

  function slatLayout(systems, thickness, width, height, sample) {
    const minSpan = Math.min(width,height);
    const scale = sample ? Math.min(1,SAMPLE_SLAT_DEPTH_RATIO*minSpan/Math.max(...systems.map((system) => system.realDepth))) : 1;
    const blade = thickness*scale;
    return systems.map((system) => {
      const vertical = system.orientation === "vertical";
      const span = vertical ? width : height;
      const angle = system.angle*Math.PI/180;
      const realDepth = Math.min(Math.max(system.realDepth*scale,0.04*scale),minSpan*1.5);
      const extent = realDepth*Math.abs(Math.cos(angle))+blade*Math.abs(Math.sin(angle));
      const across = realDepth*Math.abs(Math.sin(angle))+blade*Math.abs(Math.cos(angle));
      const available = Math.max(0,span-across);
      const count = clamp(Math.ceil(span/system.spacing-1e-9)+1,2,64);
      const positions = Array.from({ length:count }, (_,i) => -available/2+i*available/(count-1));
      return { vertical, angle, blade, realDepth, extent, across, positions };
    });
  }

  function slatSupportGrid(layouts, bounds) {
    const bars = [[],[]], seen = new Set();
    for (const layout of layouts) for (const {vertical,across,positions} of layout) {
      const rail = Math.min(0.03,across);
      for (const position of positions) {
        const key = `${vertical}:${position}:${rail}`;
        if (seen.has(key)) continue;
        seen.add(key);
        bars[vertical ? 0 : 1].push(vertical
          ? { ...bounds, x:position-rail/2, width:rail }
          : { ...bounds, y:position-rail/2, height:rail });
      }
    }
    return bars;
  }

  function buildModel(layers, shares, shading, exploded = false, dimensions = { width:1, height:1 },
    sample = dimensions.width === 1 && dimensions.height === 1) {
    const boxes = [], entries = [];
    const curtain = layers.some((layer) => layer.material?.layer === "Transparent" &&
      /^curtain wall (system|moullions and transoms)$/i.test(layer.material.category || ""));
    const { width:moduleWidth, height:moduleHeight } = dimensions;
    const moduleSize = Math.min(moduleWidth,moduleHeight), halfWidth = moduleWidth/2, halfHeight = moduleHeight/2;
    const moduleRect = { x:-halfWidth, y:-halfHeight, width:moduleWidth, height:moduleHeight };
    const hasOpaque = layers.some((layer) => layer.material?.layer === "Opaque");
    const hasTransparent = layers.some((layer) => layer.material?.layer === "Transparent");
    const fraction = hasTransparent ? (hasOpaque ? clamp((shares.Transparent || 0) / 100, 0, 1) : 1) : 0;
    const openings = curtain ? [openingRectangle(fraction,moduleWidth,moduleHeight)].filter(Boolean)
      : windowLayout(fraction,moduleWidth,moduleHeight);
    const hole = openings[0] || null, opaqueRects = panelsAround(openings,moduleRect);
    const separation = exploded ? moduleSize*0.1 : 0;
    for (const layer of layers) {
      const m = layer.material;
      if (!["Opaque", "Transparent", "Shading"].includes(m?.layer)) continue;
      const name = `${m.materialType || ""} ${m.material || ""}`.toLowerCase();
      const gap = m.thermalRole === "ventilated-air-gap";
      const sub = /^substructure/i.test(m.category || "");
      const glass = m.layer === "Transparent" && /^glazing$/i.test(m.category || "");
      const frame = m.layer === "Transparent" && /window frame|curtain wall (system|moullions and transoms|other elements)/i.test(m.category || "");
      const shade = m.layer === "Shading" && m.category === "Shading";
      const factoryPerforated = /^perforated aluminium$/i.test(m.material || "");
      const thickness = finitePositive(layer.thickness) ? layer.thickness : null;
      entries.push({ id: layer.id, name: m.material, layer: m.layer,
        color: window.calc.categoryColor(m.category),
        thickness, visualThickness: shade && thickness ? (thickness < MIN_THICKNESS ? Math.sqrt(thickness*MIN_THICKNESS) : thickness)
          : clamp(thickness || MIN_THICKNESS, MIN_THICKNESS, 0.45),
        perforationShape: /ceramic/i.test(`${m.materialType} ${m.material}`) ? "rectangular" : "circular",
        kind: gap ? "gap" : sub ? "substructure" : glass ? "glass" : frame ? "frame" :
          shade ? (shading.type === "slats" ? "slats" : "shading") :
            /insulation/i.test(m.category || "") ? "insulation" : /brick|block|masonry|ladrillo|bloque|tapial/i.test(name) ? "masonry" : "panel",
        // Factory holes are schematic and already included in the declared carbon factor.
        factoryPerforated, holesPercent: factoryPerforated && (layer.holesPercent == null || layer.holesPercent === 0)
          ? 30 : layer.holesPercent ?? 0, status: "shown",
        windowFrame: m.layer === "Transparent" && /^window frame$/i.test(m.category || "") });
      entries[entries.length-1].panelGrid = entries[entries.length-1].kind !== "masonry" &&
        m.layer === "Opaque" && /^exterior finish$/i.test(m.category || "") &&
        !/mortar|render/i.test(m.materialType || "") && !/\b(mortar|render|plaster)s?\b/i.test(m.material || "");
    }
    const coverage = clamp((shares.Shading || 0)/100,0,1);
    const shadeOpenings = shading.type === "continuous" && coverage > 0 && coverage < 1
      ? windowLayout(1-coverage,moduleWidth,moduleHeight,openings.length) : [];
    const shadeRects = coverage > 0 ? panelsAround(shadeOpenings,moduleRect) : [];
    const systems = shading.type === "slats" ? window.calc.slatGeometry(shading) : null;
    const slats = new Map(systems ? entries.filter((entry) => entry.kind === "slats").map((entry) =>
      [entry,slatLayout(systems,entry.visualThickness,moduleWidth,moduleHeight,sample)]) : []);
    const visibleShade = (entry) => entry.holesPercent >= 0 && entry.holesPercent < 100;
    const add = (rect, depth, front, entry, kind = entry.kind, perforation = null) => {
      boxes.push({ center: [rect.x + rect.width/2, rect.y + rect.height/2, front - depth/2],
        size: [rect.width, rect.height, depth], color: entry.color, rowId: entry.id, kind, perforation,
        panelGrid: entry.panelGrid, panelBounds: moduleRect });
    };
    const panes = [];
    if (hole) {
      if (curtain) {
        const stepX = Math.max(1.5,hole.width/16), stepY = Math.max(1.5,hole.height/16);
        for (let x = hole.x; x < hole.x + hole.width - 1e-8; x += stepX) {
          for (let y = hole.y; y < hole.y + hole.height - 1e-8; y += stepY) {
            panes.push({ x, y, width: Math.min(stepX, hole.x + hole.width-x), height: Math.min(stepY, hole.y+hole.height-y) });
          }
        }
      } else panes.push(...openings);
    }
    let z = 0;
    const hasFrame = entries.some((entry) => entry.kind === "frame");
    const embeddedWindow = hasOpaque && !curtain && hole && entries.some((entry) => entry.windowFrame);
    const windowEntries = embeddedWindow ? entries.filter((entry) => entry.kind === "glass" || entry.windowFrame) : [];
    for (const entry of entries) {
      if (windowEntries.includes(entry)) continue;
      entry.start = z;
      let depth = entry.visualThickness;
      if (entry.kind === "gap") {
        depth = Math.max(depth,0.04);
      } else if (entry.kind === "substructure") {
        depth = 0.06;
        let rects, bars;
        const shadingSupport = entry.layer === "Shading";
        if (shadingSupport) {
          if (shading.type === "slats") {
            rects = [moduleRect];
            bars = slatSupportGrid([...slats].filter(([layer]) => visibleShade(layer)).map(([,layout]) => layout),moduleRect);
            if (hasOpaque && bars.some((direction) => direction.length)) {
              shadingGrid(moduleRect,openings,true).forEach((perimeter,index) => {
                for (const rail of perimeter) {
                  const segments = opaqueRects.map((rect) => intersection(rail,rect)).filter(Boolean);
                  bars[index].push(...segments.flatMap((segment) => panelsAround(bars[index],segment)));
                }
              });
            }
          } else {
            rects = shadeRects;
            bars = entries.some((layer) => layer.kind === "shading" && visibleShade(layer))
              ? shadingGrid(moduleRect,shadeOpenings) : [];
          }
          if (!rects.length || !bars.some((direction) => direction.length)) {
            entry.end = z;
            entry.status = shading.type === "slats" && !systems ? "missing-geometry" : "zero-shading-area";
            continue;
          }
        } else {
          rects = entry.layer === "Opaque" ? opaqueRects : [moduleRect];
          bars = [
            gridPositions(-halfWidth,halfWidth,0.6).map((position) =>
              ({ x:position-0.015, y:-halfHeight, width:0.03, height:moduleHeight })),
            gridPositions(-halfHeight,halfHeight,0.6).map((position) =>
              ({ x:-halfWidth, y:position-0.015, width:moduleWidth, height:0.03 })),
          ];
        }
        const directions = shadingSupport ? bars.filter((direction) => direction.length) : bars;
        const railDepth = depth/directions.length;
        for (const [index,direction] of directions.entries()) {
          for (const bar of direction) for (const rect of rects) {
            const clipped = intersection(bar,rect);
            if (clipped) add(clipped,railDepth,z+(index+1)*railDepth,entry);
          }
        }
      } else if (entry.layer === "Transparent") {
        if (!hole) { entry.status="zero-area"; entry.end=z; continue; }
        if (entry.kind === "frame") {
          depth = curtain ? 0.12 : Math.max(depth,0.06);
          for (const pane of panes) for (const rect of frameParts(pane).rails) add(rect,0.06,z+depth,entry);
          if (curtain) {
            for (const x of gridPositions(hole.x+0.01,hole.x+hole.width-0.01,1.5)) {
              const railX = clamp(x,hole.x+0.025,hole.x+hole.width-0.025);
              add({x:railX-0.025,y:hole.y,width:0.05,height:hole.height},0.08,z+0.08,entry,"mullion");
              for (const y of gridPositions(hole.y+0.01,hole.y+hole.height-0.01,1.5)) {
                const bracketY = clamp(y,hole.y+0.035,hole.y+hole.height-0.035);
                add({x:railX-0.025,y:bracketY-0.035,width:0.05,height:0.07},0.04,z+0.04,entry,"bracket");
              }
            }
            for (const y of gridPositions(hole.y,hole.y+hole.height,1.5)) {
              const railY = clamp(y,hole.y+0.025,hole.y+hole.height-0.025);
              add({x:hole.x,y:railY-0.025,width:hole.width,height:0.05},0.08,z+0.08,entry,"transom");
            }
          }
        } else {
          for (const pane of panes) {
            add(frameParts(pane).inner,depth,z+depth,entry);
            if (!hasFrame && entry.kind === "glass") {
              for (const rect of frameParts(pane).rails) add(rect,depth,z+depth,entry,"frame");
            }
          }
        }
      } else if (entry.layer === "Shading") {
        const percent = entry.holesPercent;
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
          entry.status="invalid-holes"; entry.end=z; continue;
        }
        if (entry.kind === "slats") {
          const layout = slats.get(entry);
          if (!layout) {
            entry.status = "missing-geometry"; entry.end=z; continue;
          }
          depth = 0;
          entry.slatCount = 0;
          for (const {vertical,angle,blade,realDepth,extent,positions} of layout) {
            for (const position of positions) {
              if (percent !== 100) {
                const center = vertical ? [position,0,z+extent/2] : [0,position,z+extent/2];
                boxes.push({center,size:vertical ? [blade,moduleHeight,realDepth] : [moduleWidth,blade,realDepth],
                  rowId:entry.id,color:entry.color,kind:"slats",rotation:{axis:vertical ? 1 : 0,angle},
                  clipBounds:moduleRect,
                  perforation:meshPerforation(percent,moduleSize,vertical ? [1,2] : [0,2],entry.perforationShape)});
              }
            }
            entry.slatCount += positions.length;
            depth = Math.max(depth,extent);
          }
        } else {
          if (percent !== 100) for (const rect of shadeRects) {
            add(rect,depth,z+depth,entry,entry.kind,meshPerforation(percent,moduleSize,[0,1],entry.perforationShape));
          }
          if (!coverage) entry.status = "zero-shading-area";
        }
      } else {
        for (const rect of opaqueRects) add(rect,depth,z+depth,entry,entry.kind,
          entry.factoryPerforated ? meshPerforation(entry.holesPercent,moduleSize,[0,1],entry.perforationShape) : null);
      }
      entry.end = z+depth;
      z += depth+separation;
    }
    let windowBounds = null;
    if (embeddedWindow) {
      const wall = entries.filter((entry) => entry.layer === "Opaque");
      const start = Math.min(...wall.map((entry) => entry.start));
      const end = Math.max(...wall.map((entry) => entry.end));
      const center = (start+end)/2;
      const glass = windowEntries.filter((entry) => entry.kind === "glass");
      const glassDepth = glass.reduce((sum,entry) => sum+entry.visualThickness,0);
      const naturalDepth = Math.max(glassDepth,...windowEntries.filter((entry) => entry.windowFrame)
        .map((entry) => Math.max(entry.visualThickness,0.06)));
      const scale = Math.min(1,(end-start)/naturalDepth);
      let glassStart = center-glassDepth*scale/2;
      for (const entry of windowEntries) {
        const depth = (entry.windowFrame ? Math.max(entry.visualThickness,0.06) : entry.visualThickness)*scale;
        entry.start = entry.windowFrame ? center-depth/2 : glassStart;
        entry.end = entry.start+depth;
        if (!entry.windowFrame) glassStart = entry.end;
        for (const pane of panes) {
          if (entry.windowFrame) {
            for (const rect of frameParts(pane).rails) add(rect,depth,entry.end,entry);
          } else add(frameParts(pane).inner,depth,entry.end,entry);
        }
      }
      windowBounds = { start,end,center };
    }
    return { boxes, entries, hole, openings, frameShare:FRAME_SHARE, moduleArea:moduleWidth*moduleHeight,
      moduleSize, moduleWidth, moduleHeight, curtain, windowBounds };
  }

  function projectionScale(width, height, min, max, zoom) {
    return 0.94 * Math.min(width, height) / Math.max(Math.hypot(...max.map((value, axis) => value-min[axis])), 0.1) * zoom;
  }

  function facePartition(faces) {
    // Split intersecting depth ranges so large wall faces cannot hide nearer perforated panels.
    if (!faces.length) return null;
    let best = null, bestScore = Infinity;
    for (let i=0; i<Math.min(9,faces.length); i++) {
      const face = faces[Math.floor(i*faces.length/Math.min(9,faces.length))];
      const normal = face.normal, plane = normal.reduce((sum,value,axis) => sum+value*face.vertices[0][axis],0);
      let back=0, front=0, splits=0;
      for (const other of faces) {
        const values = other.vertices.map((v) => normal.reduce((sum,value,axis) => sum+value*v[axis],-plane));
        const negative = values.some((v) => v < -1e-8), positive = values.some((v) => v > 1e-8);
        if (negative) back++;
        if (positive) front++;
        if (negative && positive) splits++;
      }
      const score = Math.abs(back-front)+splits*3;
      if (score < bestScore) { bestScore=score; best={normal,plane}; }
    }
    const {normal,plane} = best, back=[], front=[], same=[];
    const distance = (v) => normal.reduce((sum,value,axis) => sum+value*v[axis],-plane);
    for (const face of faces) {
      const distances = face.vertices.map(distance);
      const negative = distances.some((v) => v < -1e-8), positive = distances.some((v) => v > 1e-8);
      if (!negative && !positive) same.push(face);
      else if (!positive) back.push(face);
      else if (!negative) front.push(face);
      else {
        const pieces=[[],[]];
        for (let i=0; i<face.vertices.length; i++) {
          const a=face.vertices[i], b=face.vertices[(i+1)%face.vertices.length];
          const da=distance(a), db=distance(b);
          if (da <= 1e-8) pieces[0].push(a);
          if (da >= -1e-8) pieces[1].push(a);
          if (da < -1e-8 && db > 1e-8 || da > 1e-8 && db < -1e-8) {
            const point=a.map((value,j) => value+(b[j]-value)*da/(da-db));
            pieces[0].push(point); pieces[1].push(point);
          }
        }
        back.push({...face,vertices:pieces[0]});
        front.push({...face,vertices:pieces[1]});
      }
    }
    return {normal,plane,same,back:facePartition(back),front:facePartition(front)};
  }

  function orderedFaces(tree, direction, result=[]) {
    if (!tree) return result;
    const positive = tree.normal.reduce((sum,value,axis) => sum+value*direction[axis],0) >= 0;
    orderedFaces(positive ? tree.back : tree.front,direction,result);
    result.push(...tree.same);
    orderedFaces(positive ? tree.front : tree.back,direction,result);
    return result;
  }

  function rotate(point, yaw, pitch) {
    const x = Math.cos(yaw) * point[0] + Math.sin(yaw) * point[2];
    const depth = -Math.sin(yaw) * point[0] + Math.cos(yaw) * point[2];
    return [x, Math.cos(pitch) * point[1] - Math.sin(pitch) * depth,
      Math.sin(pitch) * point[1] + Math.cos(pitch) * depth];
  }

  function boxVector(box, vector) {
    if (!box.rotation) return vector;
    const [x,y,z]=vector, {axis,angle}=box.rotation, c=Math.cos(angle), s=Math.sin(angle);
    return axis === 0 ? [x,c*y-s*z,s*y+c*z] : [c*x+s*z,y,-s*x+c*z];
  }

  function boxPoint(box, point) {
    return boxVector(box,point).map((value,axis) => value+box.center[axis]);
  }

  function boxFaces(box) {
    const [w,h,d]=box.size.map((value) => value/2);
    const v=[[-w,-h,-d],[w,-h,-d],[w,h,-d],[-w,h,-d],[-w,-h,d],[w,-h,d],[w,h,d],[-w,h,d]]
      .map((point) => boxPoint(box,point));
    return [
      { indices: [4,5,6,7], normal: [0,0,1], shade: 1 },
      { indices: [1,0,3,2], normal: [0,0,-1], shade: 0.88 },
      { indices: [5,1,2,6], normal: [1,0,0], shade: 0.8 },
      { indices: [0,4,7,3], normal: [-1,0,0], shade: 0.76 },
      { indices: [7,6,2,3], normal: [0,1,0], shade: 1.08 },
      { indices: [0,1,5,4], normal: [0,-1,0], shade: 0.7 },
    ].map((face) => {
      let vertices = face.indices.map((index) => v[index]);
      if (box.clipBounds) {
        const bounds = box.clipBounds;
        for (const [axis,limit,sign] of [[0,bounds.x,1],[0,bounds.x+bounds.width,-1],
          [1,bounds.y,1],[1,bounds.y+bounds.height,-1]]) {
          const clipped = [];
          for (let i=0; i<vertices.length; i++) {
            const a = vertices[i], b = vertices[(i+1)%vertices.length];
            const da = (a[axis]-limit)*sign, db = (b[axis]-limit)*sign;
            if (da >= -1e-10) clipped.push(a);
            if (da < 0 && db > 0 || da > 0 && db < 0) {
              const t = da/(da-db);
              clipped.push(a.map((value,j) => value+t*(b[j]-value)));
            }
          }
          vertices = clipped;
        }
      }
      return { ...face, localNormal:face.normal, normal:boxVector(box,face.normal), vertices, box };
    }).filter((face) => face.vertices.length >= 3);
  }

  function shadedColor(hex, factor) {
    const parts = hex.slice(1).match(/../g).map((value) => Math.round(clamp(parseInt(value, 16) * factor, 0, 255)));
    return `rgb(${parts.join(",")})`;
  }

  function insidePolygon(point, vertices) {
    let inside = false;
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const a = vertices[i], b = vertices[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  function dispose() {
    if (!mounted) return;
    mounted.observer.disconnect();
    mounted.controller.abort();
    mounted = null;
  }

  function refresh() {
    const root = document.querySelector("#facade-view");
    if (!root) { dispose(); return; }
    if (mounted?.root !== root) mount(root);
    if (!mounted) return;
    const layers = api.state.rows.map((row) => {
      const derived = api.rowDerived(row);
      return { id: row.id, material: derived.material, thickness: derived.thickness, holesPercent: row.holesPercent };
    });
    const dimensions = view.mode === "unit" ? {width:1,height:1} : viewDimensions(api.state.totalFacadeArea,view.height);
    root.querySelector("#facade-view-mode").value = view.mode;
    root.querySelector(".facade-height-control").hidden = view.mode !== "total";
    const heightInput = root.querySelector("#facade-view-height");
    if (document.activeElement !== heightInput) heightInput.value = view.height ?? "";
    heightInput.setAttribute("aria-invalid",String(!finitePositive(view.height)));
    root.querySelector(".facade-size-error").hidden = !!dimensions;
    root.querySelector(".facade-module-size").textContent = dimensions
      ? `${api.fmt(dimensions.width)} × ${api.fmt(dimensions.height)} m` : "—";
    mounted.model = buildModel(dimensions ? layers : [], api.state.facadeShares, api.state.shading, camera.exploded,
      dimensions || {width:1,height:1}, view.mode === "unit");
    mounted.patterns.clear();
    mounted.faceTree = facePartition(mounted.model.boxes.flatMap(boxFaces));
    const { model, legend } = mounted;
    const focusedLayer = legend.contains(document.activeElement) ? document.activeElement.dataset.facadeLayer : null;
    legend.replaceChildren();
    for (const entry of model.entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "facade-legend-layer";
      button.dataset.facadeLayer = entry.id;
      button.setAttribute("aria-pressed", String(camera.selected === entry.id));
      const swatch = document.createElement("span");
      swatch.className = "facade-swatch";
      swatch.style.backgroundColor = entry.color;
      swatch.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = window.i18n?.data ? window.i18n.data(entry.name) : entry.name;
      button.append(swatch, text);
      const note = document.createElement("small");
      const key = {
        "missing-geometry": "facadeMissingSlats", "invalid-holes": "shadingHolesInvalid",
        "zero-area": "facadeZeroArea", "zero-shading-area": "facadeZeroShadingArea",
      }[entry.status];
      note.textContent = key ? api.t(key) : entry.kind === "gap" ? api.t("facadeGap") :
        entry.thickness == null ? api.t("facadeSymbolicThickness") : `${api.fmt(entry.thickness)} m`;
      button.append(note);
      legend.append(button);
    }
    root.querySelector("[data-facade-control='explode']").textContent = api.t(camera.exploded ? "facadeAssemble" : "facadeExplode");
    root.querySelector("[data-facade-control='explode']").setAttribute("aria-pressed", String(camera.exploded));
    const selected = model.entries.find((entry) => entry.id === camera.selected);
    root.querySelector(".facade-selection").textContent = selected
      ? window.i18n?.data ? window.i18n.data(selected.name) : selected.name : api.t("facadeSelectLayer");
    if (focusedLayer) legend.querySelector(`[data-facade-layer="${focusedLayer}"]`)?.focus();
    draw();
  }

  function selectLayer(id) {
    if (!mounted || camera.selected === id) return;
    camera.selected = id;
    for (const button of mounted.legend.querySelectorAll("[data-facade-layer]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.facadeLayer) === id));
    }
    const entry = mounted.model.entries.find((item) => item.id === id);
    mounted.root.querySelector(".facade-selection").textContent = entry
      ? window.i18n?.data ? window.i18n.data(entry.name) : entry.name : api.t("facadeSelectLayer");
    draw();
  }

  function mount(root) {
    dispose();
    const canvas = root.querySelector("canvas"), ctx = canvas.getContext("2d");
    if (!ctx) {
      root.querySelector(".facade-view-status").textContent = api.t("facadeCanvasUnavailable");
      return;
    }
    const controller = new AbortController();
    const observer = new ResizeObserver(() => draw());
    mounted = { root, canvas, ctx, controller, observer, model: { boxes: [], entries: [] },
      faces: [], patterns: new Map(), legend: root.querySelector(".facade-legend") };
    observer.observe(canvas);
    const options = { signal: controller.signal };
    root.addEventListener("change", (event) => {
      if (event.target.id !== "facade-view-mode") return;
      view.mode = event.target.value;
      refresh();
    }, options);
    root.addEventListener("input", (event) => {
      if (event.target.id !== "facade-view-height") return;
      const value = event.target.valueAsNumber;
      view.height = finitePositive(value) ? value : null;
      event.target.setCustomValidity(view.height == null ? api.t("facadeSizeInvalid") : "");
      refresh();
    }, options);
    let drag = null;
    canvas.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, distance: 0 };
      canvas.setPointerCapture(event.pointerId);
      canvas.focus();
    }, options);
    canvas.addEventListener("pointermove", (event) => {
      if (!drag) {
        const rect = canvas.getBoundingClientRect();
        const point = [event.clientX - rect.left, event.clientY - rect.top];
        const face = [...mounted.faces].reverse().find((item) =>
          insidePolygon(point, item.screen) && !faceHoleAt(item, point));
        selectLayer(face?.box.rowId ?? null);
        return;
      }
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      drag.distance += Math.abs(dx) + Math.abs(dy);
      camera.yaw += dx * 0.009;
      camera.pitch = clamp(camera.pitch + dy * 0.009, -1.25, 1.25);
      drag.x = event.clientX; drag.y = event.clientY;
      draw();
    }, options);
    canvas.addEventListener("pointerup", (event) => {
      if (!drag) return;
      if (drag.distance < 5) {
        const rect = canvas.getBoundingClientRect();
        const point=[event.clientX-rect.left,event.clientY-rect.top];
        const face = [...mounted.faces].reverse().find((item) =>
          insidePolygon(point,item.screen) && !faceHoleAt(item,point));
        camera.selected = face?.box.rowId ?? null;
        refresh();
      }
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }, options);
    canvas.addEventListener("pointercancel", () => { drag = null; }, options);
    canvas.addEventListener("pointerleave", () => { if (!drag) selectLayer(null); }, options);
    root.addEventListener("pointerover", (event) => {
      const button = event.target.closest("[data-facade-layer]");
      if (button) selectLayer(Number(button.dataset.facadeLayer));
    }, options);
    root.addEventListener("pointerout", (event) => {
      const button = event.target.closest("[data-facade-layer]");
      if (button && !button.contains(event.relatedTarget)) selectLayer(null);
    }, options);
    root.addEventListener("focusin", (event) => {
      const button = event.target.closest("[data-facade-layer]");
      if (button) selectLayer(Number(button.dataset.facadeLayer));
    }, options);
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      camera.zoom = clamp(camera.zoom * Math.exp(-event.deltaY * 0.001), 0.5, 2.5);
      draw();
    }, { ...options, passive: false });
    canvas.addEventListener("keydown", (event) => {
      const changes = { ArrowLeft: [-0.1,0], ArrowRight: [0.1,0], ArrowUp: [0,-0.1], ArrowDown: [0,0.1] };
      if (!changes[event.key]) return;
      event.preventDefault();
      camera.yaw += changes[event.key][0];
      camera.pitch = clamp(camera.pitch + changes[event.key][1], -1.25, 1.25);
      draw();
    }, options);
    root.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.facadeLayer) camera.selected = Number(button.dataset.facadeLayer);
      if (button.dataset.facadeControl === "explode") camera.exploded = !camera.exploded;
      if (button.dataset.facadeControl === "reset") {
        camera.yaw = -0.65; camera.pitch = 0.28; camera.zoom = 1;
      }
      refresh();
    }, options);
  }

  function draw() {
    if (!mounted) return;
    const { canvas, model, root } = mounted;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    root.querySelector(".facade-view-status").textContent = model.boxes.length ? "" : api.t("facadeEmpty");
    drawScene(mounted, camera, width, height, Math.min(window.devicePixelRatio || 1, 2));
  }

  function drawScene(scene, pose, width, height, ratio = 1) {
    const { canvas, ctx, model } = scene;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!model.boxes.length) { scene.faces = []; return; }
    const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
    for (const box of model.boxes) for (const face of boxFaces(box)) for (const vertex of face.vertices) for (let axis=0; axis<3; axis++) {
      min[axis] = Math.min(min[axis],vertex[axis]);
      max[axis] = Math.max(max[axis],vertex[axis]);
    }
    const center = min.map((value, axis) => (value + max[axis]) / 2);
    const transform = (v) => rotate(v.map((value, axis) => value - center[axis]), pose.yaw, pose.pitch);
    const scale = projectionScale(width, height, min, max, pose.zoom);
    const project = (v) => { const p = transform(v); return [width / 2 + p[0] * scale, height / 2 - p[1] * scale]; };
    const direction = [0,1,2].map((axis) => rotate([0,1,2].map((i) => i === axis ? 1 : 0),pose.yaw,pose.pitch)[2]);
    const faces = orderedFaces(scene.faceTree,direction).filter((face) =>
      rotate(face.normal, pose.yaw, pose.pitch)[2] > 0.001).map((face) => ({
        ...face, screen: face.vertices.map(project), meshBasis:meshProjection(face,project),
      }));
    scene.faces = faces;
    for (const face of faces) {
      const { box, screen } = face;
      ctx.beginPath();
      screen.forEach((point, i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point));
      ctx.closePath();
      const color=shadedColor(pose.selected === box.rowId ? "#fbbf24" : box.color,face.shade);
      if (face.meshBasis) {
        const {origin,u,v}=face.meshBasis, mesh=box.perforation;
        const unitU=mesh.pitch/96, unitV=mesh.shape === "rectangular" ? mesh.pitch/96 : mesh.pitch*Math.sqrt(3)/Math.round(96*Math.sqrt(3));
        ctx.save();
        ctx.transform(u[0]*unitU,u[1]*unitU,v[0]*unitV,v[1]*unitV,...origin);
        ctx.fillStyle=meshPattern(mesh,color,scene);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle=color;
        ctx.fill();
      }
      const originalFace = boxFaces(box).find((candidate) =>
        candidate.normal.every((value,axis) => value === face.normal[axis]));
      ctx.save();
      ctx.clip();
      ctx.beginPath();
      originalFace.vertices.map(project).forEach((point,i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point));
      ctx.closePath();
      ctx.strokeStyle = pose.selected === box.rowId ? "#f59e0b" : "rgba(45,65,76,0.35)";
      ctx.lineWidth = pose.selected === box.rowId ? 1.8 : 0.65;
      ctx.stroke();
      ctx.restore();
      if (box.panelGrid && Math.abs(face.normal[2]) === 1) {
        ctx.save();
        ctx.beginPath();
        screen.forEach((point,i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point));
        ctx.closePath(); ctx.clip();
        ctx.strokeStyle = "rgba(45,65,76,0.5)"; ctx.lineWidth = 0.8;
        const bounds = box.panelBounds, z = face.vertices[0][2];
        const joint = (a,b) => { ctx.beginPath(); ctx.moveTo(...project(a)); ctx.lineTo(...project(b)); ctx.stroke(); };
        for (let x=bounds.x+0.6; x<bounds.x+bounds.width; x+=Math.max(0.6,bounds.width/100)) {
          joint([x,bounds.y,z],[x,bounds.y+bounds.height,z]);
        }
        for (let y=bounds.y+0.6; y<bounds.y+bounds.height; y+=Math.max(0.6,bounds.height/100)) {
          joint([bounds.x,y,z],[bounds.x+bounds.width,y,z]);
        }
        ctx.restore();
      }
      if (box.panelGrid) continue;
      if (!["insulation", "masonry"].includes(box.kind) || box.kind === "insulation" && face.normal[2] !== 0) continue;
      ctx.save();
      ctx.beginPath();
      screen.forEach((point,i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point));
      ctx.closePath();
      ctx.clip();
      ctx.strokeStyle = "rgba(38,61,78,0.43)";
      ctx.lineWidth = 0.65;
      const map = (u, v) => {
        const [a,b,c,d] = originalFace.vertices;
        return project(a.map((value, axis) => (1-v) * ((1-u)*value + u*b[axis]) + v*((1-u)*d[axis] + u*c[axis])));
      };
      const line = (points) => {
        ctx.beginPath();
        points.forEach(([u,v], i) => { const p = map(u,v); i ? ctx.lineTo(...p) : ctx.moveTo(...p); });
        ctx.stroke();
      };
      if (box.kind === "insulation") {
        const [a,b,,d] = originalFace.vertices;
        const lengthU = Math.hypot(...a.map((value, axis) => value-b[axis]));
        const lengthV = Math.hypot(...a.map((value, axis) => value-d[axis]));
        const cycles = Math.min(80,Math.max(2, Math.ceil(Math.max(lengthU,lengthV)/0.22)));
        const samples = cycles*20;
        for (const direction of [-1,1]) {
          line(Array.from({ length: samples+1 }, (_, i) => {
            const along = i/samples, across = 0.5 + direction*0.45*Math.sin(along*cycles*Math.PI*2);
            return lengthU > lengthV ? [along,across] : [across,along];
          }));
        }
      } else {
        const [a,b,,d] = originalFace.vertices;
        const edge = (p, q) => Math.hypot(...p.map((value, axis) => value - q[axis]));
        const rows = Math.min(64,Math.max(1, Math.ceil(edge(a, d) / 0.2)));
        const columns = Math.min(64,Math.max(1, Math.ceil(edge(a, b) / 0.25)));
        for (let row = 0; row < rows; row++) {
          line([[0,row/rows],[1,row/rows]]);
          for (let column = 0; column <= columns; column++) {
            const u = (column + (row % 2 ? 0.5 : 0)) / columns;
            if (u > 0 && u < 1) line([[u,row/rows],[u,(row+1)/rows]]);
          }
        }
      }
      ctx.restore();
    }
  }

  function modelImage(model, pose) {
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(api.t("facadeCanvasUnavailable"));
    const scene = { canvas, ctx, model, patterns:new Map(), faceTree:facePartition(model.boxes.flatMap(boxFaces)) };
    drawScene(scene, { ...pose, selected:null }, 600, 400);
    return canvas.toDataURL("image/png");
  }

  function thumbnail(layers, shares, shading) {
    return modelImage(buildModel(layers, shares, shading), {yaw:-0.65,pitch:0.28,zoom:1});
  }

  function snapshot() {
    if (!mounted) throw new Error(api.t("facadeEmpty"));
    return modelImage(mounted.model,camera);
  }

  function thumbnailView() {
    const { yaw, pitch, zoom, exploded } = camera;
    return { mode:view.mode, ...(view.mode === "total" ? {height:view.height} : {}), yaw, pitch, zoom, exploded };
  }

  function snapshotCatalogue(layers, shares, shading, totalArea, pose = thumbnailView()) {
    const sample = pose.mode === "unit";
    if ((!sample && pose.mode !== "total") || !Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch) ||
        !finitePositive(pose.zoom) || typeof pose.exploded !== "boolean") throw new Error(api.t("catalogueInvalid"));
    const dimensions = sample ? {width:1,height:1} : viewDimensions(totalArea,pose.height);
    if (!dimensions) throw new Error(api.t("facadeEmpty"));
    return modelImage(buildModel(layers,shares,shading,pose.exploded,dimensions,sample),pose);
  }

  window.facadeView = { configure: (dependencies) => { api = dependencies; }, refresh, dispose, thumbnail, snapshot,
    snapshotCatalogue, thumbnailView };
})();
