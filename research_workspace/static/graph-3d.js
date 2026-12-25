(() => {
  "use strict";

  const namespace = "http://www.w3.org/2000/svg";
  const startYaw = .50, startPitch = .32;
  const ground = -1.13;
  const minimumZoom = .4, maximumZoom = 4;
  let sceneSequence = 0;

  function svgElement(tag, attributes, label) {
    const element = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (label) element.textContent = label;
    return element;
  }

  function action(element, label, activate, signal) {
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    element.setAttribute("aria-label", label);
    element.append(svgElement("title", {}, label));
    element.addEventListener("click", activate, { signal });
    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    }, { signal });
    return element;
  }

  function safePageRank(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const floorVisibility = pitch => clamp((Math.sin(pitch) - ground / 4.5) * 3, 0, 1);

  // Camera space is right-handed. Positive depth points toward the eye.
  // Even the corners of the unit cube stay well behind the near plane.
  function camera(yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    return ([x, y, z]) => {
      const horizontal = x * cy - z * sy;
      const rotatedDepth = x * sy + z * cy;
      const depth = y * sp + rotatedDepth * cp;
      const scale = 4.5 / (4.5 - depth);
      return { x: horizontal * scale, y: (rotatedDepth * sp - y * cp) * scale, depth, scale };
    };
  }

  // Fit the projected envelope, including the actual ball radii and toolbar.
  // A single uniform scale preserves the geometry, even on portrait screens.
  function frame(entries, view, yaw, pitch, zoom) {
    const project = camera(yaw, pitch);
    const points = entries.map(entry => project(entry.point));
    const { width, height, inset } = view;
    const density = clamp(Math.min(width, height - inset) / 560, .62, 1.15);
    const radius = (entry, point, factor) =>
      clamp(entry.radius * density * point.scale * factor, 12, 51);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, rim = 0;
    points.forEach((p, i) => {
      left = Math.min(left, p.x); right = Math.max(right, p.x);
      top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
      rim = Math.max(rim, radius(entries[i], p, 1));
    });
    // Leave some room for the ground in compact layouts, without letting a
    // distant floor shrink a tall collection or displace a view from below.
    if (entries.length) {
      const floorY = project([0, ground, 0]).y;
      bottom += clamp(floorY - bottom, 0, .5) * floorVisibility(pitch);
    }
    const padding = rim + (width < 480 ? 12 : 30);
    const size = Math.min(
      Math.max(1, width - 2 * padding) / Math.max(1.4, right - left),
      Math.max(1, height - inset - 2 * padding) / Math.max(1.4, bottom - top),
    ) * zoom;
    const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
    function screen(p) {
      p.x = width / 2 + (p.x - centerX) * size;
      p.y = (height + inset) / 2 + (p.y - centerY) * size;
      return p;
    }
    points.forEach((p, i) => {
      screen(p);
      p.radius = radius(entries[i], p, Math.sqrt(zoom));
    });
    return { points, project: point => screen(project(point)) };
  }

  // Only search on initial fit or reset, never during a gesture. Bound the
  // pairwise work on large collections and keep the supplied coordinates intact.
  function openingAngle(entries, view) {
    let best = { yaw: startYaw, pitch: startPitch }, cost = Infinity;
    if (entries.length < 5 || entries.length > 120) return best;
    for (const pitch of [.32, .52, .18, .72, -.28, -.58]) {
      for (let turn = 0; turn < 24; turn++) {
        const yaw = (turn + .5) * Math.PI / 12;
        const { points } = frame(entries, view, yaw, pitch, 1);
        // Prefer a visible floor unless a lower viewpoint resolves significant overlap.
        let score = pitch < 0 ? entries.length * 2 : 0;
        for (let i = 1; i < points.length; i++) {
          const a = points[i];
          for (let j = 0; j < i; j++) {
            const b = points[j];
            const separation = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            score += 100 * Math.max(0, 1.12 - separation) ** 2 + 1 / (.25 + separation ** 2);
          }
        }
        if (score < cost) {
          cost = score;
          best = { yaw, pitch };
        }
      }
    }
    return best;
  }

  // Measure in the same typeface as the SVG, only when the viewport changes.
  // Keep full titles available to keyboard users and the evidence pane.
  function fitTitles(entries, width) {
    const context = document.createElement?.("canvas").getContext("2d");
    if (context) context.font = '600 13px "Segoe UI", "Microsoft YaHei", sans-serif';
    const limit = Math.min(width < 480 ? 156 : 232, width - 36);
    const measure = text => context ? context.measureText(text).width : Array.from(text).length * 13;
    for (const entry of entries) {
      const characters = Array.from(entry.paper.title);
      let low = 0, high = Math.min(80, characters.length);
      const prefix = n => characters.slice(0, n).join("") +
        (n < characters.length ? "…" : "");
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (measure(prefix(mid)) <= limit) low = mid;
        else high = mid - 1;
      }
      entry.text.textContent = prefix(low);
      entry.labelWidth = Math.ceil(measure(entry.text.textContent)) + 20;
      entry.plate.setAttribute("width", entry.labelWidth);
      entry.plate.setAttribute("x", -entry.labelWidth / 2);
    }
  }

  // Prioritize the inspected item, then selected endpoints, then unobstructed
  // overview labels. Never draw a leader that could be mistaken for a citation.
  function placeTitles(entries, view) {
    const { width, height, inset } = view;
    const occupied = [];
    const candidates = entries.filter(entry => entry.priority > 0).sort((a, b) =>
      b.priority - a.priority || a.paper.rank - b.paper.rank);
    for (const entry of candidates) {
      const { x, y, radius } = entry.screen;
      if (x < 0 || x > width || y < inset || y > height) continue;
      const half = entry.labelWidth / 2;
      const dx = radius + half + 7, dy = radius + 21;
      const options = [[x, y - dy], [x, y + dy], [x + dx, y], [x - dx, y],
        [x, y - dy - 22], [x, y + dy + 22]];
      let best = null, cost = Infinity;
      for (const [cx, cy] of options) {
        const tx = clamp(cx, half + 6, width - half - 6);
        const ty = clamp(cy, inset + 17, height - 17);
        let penalty = Math.hypot(cx - tx, cy - ty) * .05 + (Math.abs(cy - y) > dy + 1 ? 5 : 0);
        for (const other of occupied) {
          if (Math.abs(tx - other.x) < half + other.half + 4 && Math.abs(ty - other.y) < 30) penalty += 10000;
        }
        for (const { screen: point } of entries) {
          const gap = Math.hypot(Math.max(0, Math.abs(tx - point.x) - half), Math.max(0, Math.abs(ty - point.y) - 13));
          if (gap < point.radius + 3) penalty += point === entry.screen ? 1000 : 100;
        }
        if (penalty < cost) {
          cost = penalty;
          best = { x: tx, y: ty, half };
        }
      }
      if (entry.priority === 1 && cost >= 100) continue;
      occupied.push(best);
      entry.title.setAttribute("transform", `translate(${best.x} ${best.y})`);
      entry.title.setAttribute("visibility", "visible");
    }
  }

  function citationPath(a, b, selfLoop = false, coincidentDirection = 1) {
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const sourceRadius = a.radius + 1;
    const targetRadius = b.radius + 4;

    if (selfLoop) {
      const k = Math.SQRT1_2;
      const reach = Math.max(36, a.radius * 2.5);
      return [
        `M ${a.x + k * sourceRadius} ${a.y - k * sourceRadius}`,
        `C ${a.x + reach} ${a.y - reach * 1.5}`,
        `${a.x - reach} ${a.y - reach * 1.5}`,
        `${a.x - k * targetRadius} ${a.y - k * targetRadius}`,
      ].join(" ");
    }

    const dx = distance > 1e-6 ? (b.x - a.x) / distance : coincidentDirection;
    const dy = distance > 1e-6 ? (b.y - a.y) / distance : 0;
    const nx = -dy;
    const ny = dx;

    // Route around closely overlapping spheres so curves stay visible and selectable.
    if (distance <= sourceRadius + targetRadius + 8) {
      const reach = Math.max(32, sourceRadius + targetRadius);
      const start = { x: a.x + nx * sourceRadius, y: a.y + ny * sourceRadius };
      const end = { x: b.x + nx * targetRadius, y: b.y + ny * targetRadius };
      return [
        `M ${start.x} ${start.y}`,
        `C ${start.x + nx * reach - dx * reach}`,
        `${start.y + ny * reach - dy * reach}`,
        `${end.x + nx * reach + dx * reach}`,
        `${end.y + ny * reach + dy * reach}`,
        `${end.x} ${end.y}`,
      ].join(" ");
    }

    // Depth separation opens the arc while reciprocal links stay on opposite sides.
    const curve = Math.min(42, distance * (.12 + .04 * Math.abs(a.depth - b.depth)));
    const control = {
      x: (a.x + b.x) / 2 + nx * curve,
      y: (a.y + b.y) / 2 + ny * curve,
    };

    function point(t) {
      const u = 1 - t;
      return {
        x: u * u * a.x + 2 * u * t * control.x + t * t * b.x,
        y: u * u * a.y + 2 * u * t * control.y + t * t * b.y,
      };
    }

    // In chord coordinates the curve is (distance*t, 2*curve*t*(1-t)).
    // Its symmetry lets both rims use the same squared-distance search, with
    // no temporary points or square roots inside the per-frame clipping loop.
    function trim(radius) {
      let low = 0, high = 1;
      for (let i = 0; i < 32; i++) {
        const t = (low + high) / 2;
        const x = distance * t, y = 2 * curve * t * (1 - t);
        if (x * x + y * y < radius * radius) low = t;
        else high = t;
      }
      return (low + high) / 2;
    }
    const t0 = trim(sourceRadius);
    const t1 = 1 - trim(targetRadius);

    const start = point(t0);
    const end = point(t1);
    const clippedControl = {
      x: start.x + (t1 - t0) * ((1 - t0) * (control.x - a.x) + t0 * (b.x - control.x)),
      y: start.y + (t1 - t0) * ((1 - t0) * (control.y - a.y) + t0 * (b.y - control.y)),
    };
    return `M ${start.x} ${start.y} Q ${clippedControl.x} ${clippedControl.y} ${end.x} ${end.y}`;
  }

  function mount(host, { graph, onNode, onEdge, onZoom }) {
    const positions = graph.scene.positions;
    if (!graph.nodes.every(({ id }) => Array.isArray(positions[id]) &&
      positions[id].length === 3 && positions[id].every((axis) => Number.isFinite(axis) && Math.abs(axis) <= 1))) {
      throw new Error("三维布局坐标不完整");
    }

    const controller = new AbortController();
    const { signal } = controller;

    const id = `citation-scene-${++sceneSequence}`;
    const svg = svgElement("svg", {
      viewBox: "0 0 800 540",
      class: "ex-network-svg ex-graph-3d",
      role: "group",
      tabindex: "0",
      "aria-label": "三维引用图谱。方向键旋转，Tab 键选择论文或引用。",
    });
    const defs = svgElement("defs", {});
    const floor = svgElement("g", { "aria-hidden": "true", "pointer-events": "none" });
    const edgeLayer = svgElement("g", {});
    const nodeLayer = svgElement("g", {});
    const labelLayer = svgElement("g", { class: "ex-spatial-labels", "aria-hidden": "true", "pointer-events": "none" });
    svg.append(defs, floor, edgeLayer, nodeLayer, labelLayer);

    const decorative = { "aria-hidden": "true", "pointer-events": "none" };
    function radial(name, stops, attributes = {}) {
      const gradient = svgElement("radialGradient", { id: `${id}-${name}`, ...attributes });
      for (const [offset, color, opacity = 1] of stops) {
        gradient.append(svgElement("stop", {
          offset: `${offset}%`, "stop-color": color, "stop-opacity": opacity,
        }));
      }
      defs.append(gradient);
    }

    // Studio matte-ceramic mineral shading: role-aware architectural palette with wide softbox diffusion.
    const materials = {
      foundational: ["#d6f2ec", "#5bb3a6", "#1d7a70", "#13524c", "#216b63"],
      bridge: ["#d8e6ff", "#6b8fe0", "#3256b0", "#1d377d", "#2a4999"],
      frontier: ["#e2efff", "#7fa8e6", "#4874be", "#2d508e", "#3c62a6"],
      isolated: ["#e5ecf5", "#9db0c9", "#647996", "#465973", "#586d8a"],
      local: ["#d8e6ff", "#6b8fe0", "#3256b0", "#1d377d", "#2a4999"],
      external: ["#ffffff", "#eff3f8", "#cdd8e5", "#a3b3c6", "#b8c6d8"],
      active: ["#fff6e4", "#f0b45d", "#d47922", "#9e4d0c", "#b86016"],
    };
    const materialStrokes = {
      foundational: "#17625a",
      bridge: "#264596",
      frontier: "#375ea0",
      isolated: "#536783",
      local: "#264596",
      external: "#8fa3ba",
      active: "#b66016",
    };
    for (const [kind, colors] of Object.entries(materials)) {
      radial(kind, [0, 24, 62, 90, 100].map((offset, i) => [offset, colors[i]]),
        { cx: "50%", cy: "50%", r: "74%", fx: "34%", fy: "26%" });
    }
    radial("specular", [[0, "#ffffff", .20], [52, "#ffffff", .06], [100, "#ffffff", 0]]);
    radial("rim", [[84, "#ffffff", 0], [96, "#ffffff", .22], [100, "#ffffff", .05]]);
    radial("bounce", [[0, "#f4f8ff", .18], [62, "#f4f8ff", .06], [100, "#f4f8ff", 0]]);
    radial("shadow", [[0, "#1a2c4e", .28], [46, "#365078", .11], [100, "#506c96", 0]]);
    radial("field", [[0, "#c7d7ec", .16], [56, "#e3ecf7", .08], [100, "#f7f9fd", 0]]);

    const field = svgElement("ellipse", { fill: `url(#${id}-field)`, ...decorative });
    const rings = [.54, 1.08, 1.62].map((radius, index) => ({
      radius, ring: svgElement("ellipse", {
        class: "ex-spatial-contour", opacity: .16 - index * .045, fill: "none", ...decorative,
      }),
    }));
    floor.append(field, ...rings.map(({ ring }) => ring));
    const grid = [];
    for (let index = -6; index <= 6; index += 1) {
      const axis = index * .27;
      grid.push([[-1.62, ground, axis], [1.62, ground, axis]]);
      grid.push([[axis, ground, -1.62], [axis, ground, 1.62]]);
    }
    const gridLines = grid.map((_, i) => svgElement("line", {
      stroke: "#8fa5c0", "stroke-width": .65, opacity: .12 - Math.abs(Math.floor(i / 2) - 6) * .015,
    }));
    floor.append(...gridLines);

    const peak = graph.nodes.reduce((best, paper) => Math.max(best, safePageRank(paper.pagerank)), .001);
    const nodes = new Map(graph.nodes.map((paper) => {
      const kind = paper.kind === "external_metadata" ? "external" : "local";
      const role = paper.structural_role;
      const material = kind === "external"
        ? "external"
        : role === "foundational"
          ? "foundational"
          : role === "bridge"
            ? "bridge"
            : (role === "frontier" || role === "survey_frontier")
              ? "frontier"
              : role === "isolated"
                ? "isolated"
                : "local";
      const caption = paper.rank == null ? paper.title : `局域排名 ${paper.rank}，${paper.title}`;
      const name = paper.structural_role_label ? `${caption}，${paper.structural_role_label}` : caption;
      const group = action(svgElement("g", { class: "ex-spatial-node" }), name, () => onNode(paper.id), signal);
      const circle = svgElement("circle", { class: "ex-spatial-ball", "stroke-width": "0.75" });
      const shadow = svgElement("circle", { r: 1, fill: `url(#${id}-shadow)` });
      const stem = svgElement("line", { class: "ex-spatial-stem", ...decorative });
      floor.append(shadow, stem);
      // Unit coordinates let all optical layers follow the projected radius in one write.
      const optics = svgElement("g", { class: "ex-spatial-optics", ...decorative });
      optics.append(
        svgElement("ellipse", { rx: .54, ry: .20, cy: .66, fill: `url(#${id}-bounce)`, ...decorative }),
        svgElement("circle", { r: .99, fill: `url(#${id}-rim)`, ...decorative }),
        svgElement("ellipse", {
          rx: .60, ry: .42, transform: "translate(-.14 -.30) rotate(-18)",
          fill: `url(#${id}-specular)`, ...decorative,
        }),
      );
      if (["foundational", "bridge", "frontier", "survey_frontier"].includes(paper.structural_role)) {
        optics.append(svgElement("circle", {
          r: 1.24, pathLength: 100, fill: "none", class: "ex-spatial-role",
          "data-role": paper.structural_role, ...decorative,
        }));
      }
      const halo = svgElement("circle", { class: "ex-spatial-halo", fill: "none", ...decorative });
      const rank = svgElement("text", {
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle", dy: ".35em",
        class: "ex-spatial-rank", fill: kind === "external" ? "#22364f" : "#ffffff", "font-weight": "600",
      }, paper.rank == null ? "" : String(paper.rank));
      const title = svgElement("g", { class: "ex-spatial-label", visibility: "hidden" });
      const plate = svgElement("rect", { y: -13, height: 26, rx: 8 });
      const text = svgElement("text", { "text-anchor": "middle", dy: ".34em" });
      title.append(plate, text);
      group.dataset.nodeId = paper.id;
      group.append(circle, optics, halo, rank);
      nodeLayer.append(group);
      labelLayer.append(title);
      const radius = 12 + 16 * Math.sqrt(safePageRank(paper.pagerank) / peak);
      return [paper.id, { paper, point: positions[paper.id], kind, material, group, circle, optics, halo, shadow, stem, rank, title, text, plate, radius }];
    }));

    const edges = graph.edges.filter((edge) => nodes.has(edge.source) && nodes.has(edge.target)).map((edge, index) => {
      const source = nodes.get(edge.source);
      const target = nodes.get(edge.target);
      const label = `查看引用依据：${source.paper.title} → ${target.paper.title}`;
      const group = action(svgElement("g", { class: "ex-spatial-edge" }), label, () => onEdge(edge), signal);
      const markerId = `${id}-arrow-${index}`;
      const edgeDefs = svgElement("defs", {});
      const marker = svgElement("marker", {
        id: markerId, viewBox: "0 0 10 10", refX: 9, refY: 5,
        markerWidth: 9, markerHeight: 9, markerUnits: "userSpaceOnUse", orient: "auto",
      });
      marker.append(svgElement("path", { class: "ex-spatial-edge-arrow", d: "M1 1 L9 5 L1 9 Z", fill: "#68869b" }));
      edgeDefs.append(marker);
      const hit = svgElement("path", { class: "ex-spatial-edge-hit", stroke: "transparent", "stroke-width": "14", fill: "none" });
      const line = svgElement("path", {
        class: "ex-spatial-edge-line", fill: "none", stroke: "#68869b",
        "pointer-events": "none", "marker-end": `url(#${markerId})`,
      });
      const glow = svgElement("path", { class: "ex-spatial-glow", fill: "none", ...decorative });
      const flow = svgElement("path", { class: "ex-spatial-flow", fill: "none", ...decorative });
      group.dataset.edgeId = edge.id;
      group.append(edgeDefs, hit, line, glow, flow);
      edgeLayer.append(group);
      return { edge, source, target, group, hit, line, glow, flow };
    });

    let yaw = startYaw, pitch = startPitch, zoom = 1;
    let hasSelection = false;
    let hoveredNodeId = null, focusedNodeId = null;
    const reducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)");
    const minSpeed = .00008, maxSpeed = .005, decayMs = 120; // radians per millisecond
    let pointer = null, coast = null, pendingFrame = null, dirty = false, destroyed = false;
    let paintedOrder = [...nodes.values()];
    const entries = [...nodes.values()];
    let view = null, home = null, rotated = false;

    function resize() {
      if (destroyed || svg.isConnected === false) return;
      const width = svg.clientWidth || 800, height = svg.clientHeight || 540;
      const toolbar = host.parentElement?.querySelector(".ex-graph-toolbar");
      const inset = toolbar && getComputedStyle(toolbar).position === "absolute"
        ? toolbar.offsetTop + toolbar.offsetHeight + 6 : 0;
      if (view && width === view.width && height === view.height && inset === view.inset) return;
      view = { width, height, inset };
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      fitTitles(entries, width);
      home = openingAngle(entries, view);
      if (!rotated) ({ yaw, pitch } = home);
      draw();
    }

    for (const { paper, group } of nodes.values()) {
      group.addEventListener("pointerenter", () => {
        hoveredNodeId = paper.id;
        scheduleDraw();
      }, { signal });
      group.addEventListener("pointerleave", () => {
        if (hoveredNodeId === paper.id) {
          hoveredNodeId = null;
          scheduleDraw();
        }
      }, { signal });
      group.addEventListener("focusin", () => {
        focusedNodeId = paper.id;
        scheduleDraw();
      }, { signal });
      group.addEventListener("focusout", (event) => {
        if (group.contains(event.relatedTarget)) return;
        if (focusedNodeId === paper.id) focusedNodeId = null;
        scheduleDraw();
      }, { signal });
    }

    // Selection is independent of camera motion. Cache the one-hop neighborhood
    // and the highlighted edges so the render loop only updates their geometry.
    function select(nodeId, edgeId, pathNodes, pathEdges) {
      const hasPath = pathEdges.size > 0 || pathNodes.size > 0;
      hasSelection = nodeId != null || edgeId != null || hasPath;
      const selected = new Set(pathNodes);
      const neighbors = new Set();
      if (nodeId != null) selected.add(nodeId);
      for (const item of edges) {
        const { edge, group } = item;
        const active = edge.id === edgeId || pathEdges.has(edge.id);
        const outgoing = !hasPath && nodeId != null && edge.source === nodeId;
        const incoming = !hasPath && nodeId != null && edge.target === nodeId;
        if (active) {
          selected.add(edge.source);
          selected.add(edge.target);
        }
        if (outgoing) neighbors.add(edge.target);
        if (incoming) neighbors.add(edge.source);
        item.active = active;
        item.related = outgoing || incoming;
        group.setAttribute("aria-pressed", String(active));
        group.dataset.relation = outgoing && incoming ? "self" : outgoing ? "outgoing" : incoming ? "incoming" : "";
      }
      for (const entry of entries) {
        const active = selected.has(entry.paper.id);
        const paletteKey = active ? "active" : entry.material;
        entry.active = active;
        entry.muted = hasSelection && !active && !neighbors.has(entry.paper.id);
        entry.group.setAttribute("aria-pressed", String(active));
        entry.circle.setAttribute("fill", `url(#${id}-${paletteKey})`);
        entry.circle.setAttribute("stroke", materialStrokes[paletteKey] || "#264596");
        entry.circle.setAttribute("stroke-dasharray", entry.kind === "external" ? "3 2.5" : "none");
        entry.rank.setAttribute("fill", !active && entry.kind === "external" ? "#22364f" : "#ffffff");
        entry.title.classList.toggle("is-active", active);
      }
    }

    function draw() {
      const { points, project } = frame(entries, view, yaw, pitch, zoom);
      grid.forEach(([from, to], index) => {
        const a = project(from), b = project(to), line = gridLines[index];
        line.setAttribute("x1", a.x); line.setAttribute("y1", a.y);
        line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
      });

      // Project the two local ground-plane tangents to form a shadow ellipse.
      // Its footprint spreads and softens with clearance above the plane.
      floor.setAttribute("opacity", floorVisibility(pitch));
      // A world-space circle projects to an ellipse. Its near and far extrema
      // lie on the camera depth axis, with a horizontal scale equal to their
      // geometric mean. This keeps the rings on the grid, even at steep pitch.
      const center = project([0, ground, 0]);
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      const unit = (project([cy, ground, -sy]).x - center.x) / center.scale;
      function contour(el, radius) {
        const near = project([sy * radius, ground, cy * radius]);
        const far = project([-sy * radius, ground, -cy * radius]);
        el.setAttribute("cx", center.x);
        el.setAttribute("cy", (near.y + far.y) / 2);
        el.setAttribute("rx", radius * unit * Math.sqrt(near.scale * far.scale));
        el.setAttribute("ry", Math.abs(near.y - far.y) / 2);
      }
      contour(field, 1.96);
      for (const { ring, radius } of rings) contour(ring, radius);

      function groundShadow({ point: [x, y, z], screen, shadow, stem, active }, muted) {
        const clearance = y - ground;
        const origin = project([x, ground, z]);
        const u = project([x + .01, ground, z]), v = project([x, ground, z + .01]);
        const spread = screen.radius * (1.55 + clearance) * origin.scale / screen.scale;
        const factor = spread / Math.max(.001, Math.hypot(u.x - origin.x, v.x - origin.x));
        const matrix = [u.x - origin.x, u.y - origin.y, v.x - origin.x, v.y - origin.y]
          .map(axis => axis * factor);
        shadow.setAttribute("transform", `matrix(${matrix.join(" ")} ${origin.x} ${origin.y})`);
        shadow.setAttribute("opacity", (muted ? .12 : .38) / (1 + clearance * 2.2));
        // Project the vertical segment through the same camera as the shadow.
        const dx = origin.x - screen.x, dy = origin.y - screen.y;
        const t = screen.radius / Math.max(screen.radius, Math.hypot(dx, dy));
        stem.setAttribute("x1", screen.x + t * dx);
        stem.setAttribute("y1", screen.y + t * dy);
        stem.setAttribute("x2", origin.x);
        stem.setAttribute("y2", origin.y);
        stem.setAttribute("opacity", muted ? .06 : active ? .48 : .18);
        stem.setAttribute("stroke", active ? "#be6e28" : "#6c84a3");
      }

      entries.forEach((entry, i) => {
        entry.screen = points[i];
        const { x, y, depth, radius } = entry.screen;
        const hovered = entry.paper.id === hoveredNodeId || entry.paper.id === focusedNodeId;
        const muted = entry.muted && !hovered;
        const proximity = clamp(.5 + depth / 3, 0, 1);
        groundShadow(entry, muted);
        entry.group.setAttribute("transform", `translate(${x} ${y})`);
        entry.group.setAttribute("opacity", muted ? .38 + .20 * proximity :
          entry.active || hovered ? 1 : .86 + .14 * proximity);
        entry.circle.setAttribute("r", radius);
        entry.optics.setAttribute("transform", `scale(${radius})`);
        entry.optics.setAttribute("opacity", .78 + .22 * proximity);
        entry.halo.setAttribute("r", radius + 5.5);
        entry.rank.setAttribute("font-size", clamp(radius * .78, 11, 15));
        const overview = !hasSelection &&
          entry.paper.rank > 0 && entry.paper.rank <= (view.width < 600 ? 1 : 3);
        entry.priority = hovered ? 3 : entry.active ? 2 : overview ? 1 : 0;
        entry.title.setAttribute("visibility", "hidden");
        entry.title.classList.toggle("is-hovered", hovered);
      });
      placeTitles(entries, view);

      // Keep keyboard focus stable while navigating nodes; re-sort when order changes and nodes are unfocused.
      const depthOrder = [...entries].sort((a, b) =>
        a.screen.depth - b.screen.depth ||
        (String(a.paper.id) < String(b.paper.id) ? -1 : String(a.paper.id) > String(b.paper.id) ? 1 : 0)
      );
      const orderChanged = depthOrder.some((entry, index) => entry !== paintedOrder[index]);
      if (orderChanged && !nodeLayer.contains(document.activeElement)) {
        for (const { group } of depthOrder) nodeLayer.append(group);
        paintedOrder = depthOrder;
      }

      for (const { edge, source, target, hit, line, glow, flow, active, related } of edges) {
        const a = source.screen, b = target.screen;
        const shape = citationPath(
          a,
          b,
          edge.source === edge.target,
          String(edge.source) < String(edge.target) ? 1 : -1,
        );
        hit.setAttribute("d", shape);
        line.setAttribute("d", shape);
        if (active || related) glow.setAttribute("d", shape);
        if (active) flow.setAttribute("d", shape);
        const dim = !related && !active && hasSelection;
        const depth = clamp((a.depth + b.depth) / 4 + .5, 0, 1);
        line.setAttribute("stroke-width", active ? 3 : related ? 2.2 : 1.25 + .55 * depth);
        line.setAttribute("opacity", dim ? .09 + .11 * depth : active || related ? 1 : .51 + .36 * depth);
      }
    }

    function rotate(horizontal, vertical) {
      rotated = true;
      yaw += horizontal;
      pitch = clamp(pitch + vertical, -Math.PI / 2 + .02, Math.PI / 2 - .02);
    }

    // Share one frame between input and coasting. Integrating the exponential
    // over elapsed time keeps travel consistent across different refresh rates.
    function paint(time) {
      pendingFrame = null;
      if (destroyed) return;
      if (coast && !reducedMotion?.matches) {
        const elapsed = time - coast.time;
        const dt = Number.isFinite(elapsed) ? Math.max(1, elapsed) : 1000 / 60;
        coast.time = time;
        const decay = Math.exp(-dt / decayMs);
        const travel = decayMs * (1 - decay);
        const before = pitch;
        rotate(coast.vx * travel, coast.vy * travel);
        coast.vx *= decay;
        coast.vy = pitch === before ? 0 : coast.vy * decay;
        if (Math.hypot(coast.vx, coast.vy) < minSpeed) coast = null;
      } else {
        coast = null;
      }
      dirty = false;
      draw();
      if (coast) pendingFrame = requestAnimationFrame(paint);
    }

    function scheduleDraw() {
      if (destroyed) return;
      dirty = true;
      if (pendingFrame === null) pendingFrame = requestAnimationFrame(paint);
    }

    function brake() {
      if (pointer) pointer.vx = pointer.vy = 0;
      if (!coast) return;
      coast = null;
      if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
      pendingFrame = null;
      // Preserve the last drag sample or selection if interrupted before paint.
      if (dirty) {
        dirty = false;
        draw();
      }
    }

    function setZoom(value) {
      if (destroyed) return;
      brake();
      if (!Number.isFinite(value)) {
        throw new TypeError("缩放值必须是有限数值");
      }
      zoom = clamp(value, minimumZoom, maximumZoom);
      onZoom(zoom);
      scheduleDraw();
    }

    svg.addEventListener("keydown", (event) => {
      brake();
      const steps = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.14], ArrowDown: [0, .14] };
      if (event.target !== svg || !Object.hasOwn(steps, event.key)) return;
      event.preventDefault();
      rotate(...steps[event.key]);
      scheduleDraw();
    }, { signal });
    svg.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return brake();
      setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false, signal });
    const eventTime = event => Number.isFinite(event.timeStamp) ? event.timeStamp : Date.now();
    svg.addEventListener("pointerdown", (event) => {
      brake();
      if (pointer || event.button !== 0 || event.target.closest("[role=button]")) return;
      event.preventDefault();
      svg.focus({ preventScroll: true });
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: eventTime(event), vx: 0, vy: 0 };
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("is-dragging");
    }, { signal });
    // Cancel only native gestures that start on the rotating surface. A fling
    // otherwise suppresses the next tap in Chromium even after pointerup.
    svg.addEventListener("touchstart", (event) => {
      if (pointer && event.cancelable) event.preventDefault();
    }, { passive: false, signal });
    svg.addEventListener("pointermove", (event) => {
      if (!pointer || pointer.id !== event.pointerId) return;
      const now = eventTime(event);
      const dt = Math.max(4, now - pointer.time);
      const dx = (event.clientX - pointer.x) * .008;
      const before = pitch;
      rotate(dx, (event.clientY - pointer.y) * .008);
      const dy = pitch - before;
      // Smooth short, irregular pointer samples and cap unusually fast flicks.
      const weight = 1 - Math.exp(-dt / 24);
      const divisor = Math.max(dt, Math.hypot(dx, dy) / maxSpeed);
      pointer.vx += (dx / divisor - pointer.vx) * weight;
      pointer.vy += (dy / divisor - pointer.vy) * weight;
      pointer.time = now;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      scheduleDraw();
    }, { signal });
    function release(event, allowCoast = false) {
      if (!pointer || pointer.id !== event.pointerId) return;
      const { vx, vy, time } = pointer;
      pointer = null;
      svg.classList.remove("is-dragging");
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      const end = eventTime(event);
      const pause = Math.max(0, end - time);
      const strength = Math.exp(-pause / 45);
      if (allowCoast && !reducedMotion?.matches && pause < 90 && Math.hypot(vx, vy) * strength > minSpeed) {
        coast = { vx: vx * strength, vy: vy * strength, time: end };
        if (pendingFrame === null) pendingFrame = requestAnimationFrame(paint);
      }
    }
    svg.addEventListener("pointerup", event => release(event, true), { signal });
    svg.addEventListener("pointercancel", release, { signal });
    svg.addEventListener("lostpointercapture", release, { signal });

    select(null, null, new Set(), new Set());
    host.replaceChildren(svg);
    resize();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(svg);
    if (!observer) window.addEventListener?.("resize", resize, { signal });
    return {
      setSelection(nextNode, nextEdge, nextPathNodes = [], nextPathEdges = []) {
        if (destroyed) return;
        select(nextNode, nextEdge,
          new Set(Array.isArray(nextPathNodes) ? nextPathNodes : []),
          new Set(Array.isArray(nextPathEdges) ? nextPathEdges : []));
        scheduleDraw();
      },
      setZoom,
      reset() {
        if (destroyed) return;
        rotated = false;
        ({ yaw, pitch } = home);
        setZoom(1);
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
        coast = null;
        observer?.disconnect();
        controller.abort();
        const pointerId = pointer?.id;
        pointer = null;
        if (pointerId != null && svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId);
        svg.classList.remove("is-dragging");
        svg.remove();
      },
    };
  }

  window.ResearchGraph3D = Object.freeze({ mount });
})();
