(() => {
  "use strict";

  const namespace = "http://www.w3.org/2000/svg";
  const startYaw = .50, startPitch = .32;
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
        let score = pitch < 0 ? 1 : 0;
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

    const curve = Math.min(14, distance * .12);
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

    let low = 0, high = 1;
    for (let i = 0; i < 32; i += 1) {
      const mid = (low + high) / 2;
      const p = point(mid);
      if (Math.hypot(p.x - a.x, p.y - a.y) < sourceRadius) low = mid;
      else high = mid;
    }
    const t0 = (low + high) / 2;

    low = 0;
    high = 1;
    for (let i = 0; i < 32; i += 1) {
      const mid = (low + high) / 2;
      const p = point(mid);
      if (Math.hypot(p.x - b.x, p.y - b.y) > targetRadius) low = mid;
      else high = mid;
    }
    const t1 = (low + high) / 2;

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

    // Cool key light above the rank, warm focal material and reflected rim.
    const gradients = {
      local: ["#e9ffff", "#50c5d2", "#116082", "#10375a", "#4a9fb8"],
      external: ["#ffffff", "#b4c5da", "#526986", "#304765", "#9eb1c8"],
      active: ["#fff9d8", "#ffca69", "#ae5719", "#79370d", "#ffc270"],
    };
    for (const [kind, colors] of Object.entries(gradients)) {
      const gradient = svgElement("radialGradient", {
        id: `${id}-${kind}`, cx: "50%", cy: "50%", fx: "30%", fy: "12%", r: "50%",
      });
      [0, 22, 49, 87, 100].forEach((offset, index) => {
        gradient.append(svgElement("stop", { offset: `${offset}%`, "stop-color": colors[index] }));
      });
      defs.append(gradient);
    }
    const shadowFill = svgElement("radialGradient", { id: `${id}-shadow` });
    for (const offset of [0, 100]) {
      shadowFill.append(svgElement("stop", { offset: `${offset}%`, "stop-color": "#173957",
        "stop-opacity": offset ? 0 : 1 }));
    }
    defs.append(shadowFill);

    const ground = -1.13;
    const grid = [];
    for (let index = -6; index <= 6; index += 1) {
      const axis = index * .27;
      grid.push([[-1.62, ground, axis], [1.62, ground, axis]]);
      grid.push([[axis, ground, -1.62], [axis, ground, 1.62]]);
    }
    const gridLines = grid.map((_, i) => svgElement("line", {
      stroke: "#7195b4", opacity: .23 - Math.abs(Math.floor(i / 2) - 6) * .026,
    }));
    floor.append(...gridLines);

    const peak = graph.nodes.reduce((best, paper) => Math.max(best, safePageRank(paper.pagerank)), .001);
    const nodes = new Map(graph.nodes.map((paper) => {
      const kind = paper.kind === "external_metadata" ? "external" : "local";
      const name = paper.rank == null ? paper.title : `局域排名 ${paper.rank}，${paper.title}`;
      const group = action(svgElement("g", { class: "ex-spatial-node" }), name, () => onNode(paper.id), signal);
      const circle = svgElement("circle", { class: "ex-spatial-ball", "stroke-width": "1.25" });
      const shadow = svgElement("circle", { r: 1, fill: `url(#${id}-shadow)` });
      floor.append(shadow);
      const halo = svgElement("circle", { class: "ex-spatial-halo", fill: "none", "pointer-events": "none" });
      const rank = svgElement("text", {
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle", dy: ".34em",
        class: "ex-spatial-rank", fill: "#fff", "font-weight": "700",
      }, paper.rank == null ? "" : String(paper.rank));
      const title = svgElement("g", { class: "ex-spatial-label", visibility: "hidden" });
      const plate = svgElement("rect", { y: -13, height: 26, rx: 7 });
      const text = svgElement("text", { "text-anchor": "middle", dy: ".34em" });
      title.append(plate, text);
      group.dataset.nodeId = paper.id;
      group.append(circle, halo, rank);
      nodeLayer.append(group);
      labelLayer.append(title);
      const radius = 12 + 16 * Math.sqrt(safePageRank(paper.pagerank) / peak);
      return [paper.id, { paper, point: positions[paper.id], kind, group, circle, halo, shadow, rank, title, text, plate, radius }];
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
      group.dataset.edgeId = edge.id;
      group.append(edgeDefs, hit, line);
      edgeLayer.append(group);
      return { edge, source, target, group, hit, line };
    });

    let yaw = startYaw, pitch = startPitch, zoom = 1;
    let nodeId = null, edgeId = null;
    let pathNodes = new Set(), pathEdges = new Set();
    let hoveredNodeId = null, focusedNodeId = null;
    let pointer = null, pendingFrame = 0, destroyed = false;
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

    function draw() {
      const { points, project } = frame(entries, view, yaw, pitch, zoom);
      grid.forEach(([from, to], index) => {
        const a = project(from), b = project(to), line = gridLines[index];
        line.setAttribute("x1", a.x); line.setAttribute("y1", a.y);
        line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
      });

      // Project the two local ground-plane tangents to form a shadow ellipse.
      // Its footprint spreads and softens with clearance above the plane.
      const incidence = Math.sin(pitch) - ground / 4.5;
      floor.setAttribute("opacity", clamp(incidence * 3, 0, 1));
      function groundShadow({ point: [x, y, z], screen, shadow }) {
        const clearance = y - ground;
        const origin = project([x, ground, z]);
        const u = project([x + .01, ground, z]), v = project([x, ground, z + .01]);
        const spread = screen.radius * (1.55 + clearance) * origin.scale / screen.scale;
        const factor = spread / Math.max(.001, Math.hypot(u.x - origin.x, v.x - origin.x));
        const matrix = [u.x - origin.x, u.y - origin.y, v.x - origin.x, v.y - origin.y]
          .map(axis => axis * factor);
        shadow.setAttribute("transform", `matrix(${matrix.join(" ")} ${origin.x} ${origin.y})`);
        shadow.setAttribute("opacity", .28 / (1 + clearance * 3));
      }

      const activeEdge = edges.find(({ edge }) => edge.id === edgeId)?.edge;
      const hasPath = pathEdges.size > 0 || pathNodes.size > 0;
      entries.forEach((entry, i) => {
        entry.screen = points[i];
        groundShadow(entry);
        const { x, y } = entry.screen;
        const onPath = pathNodes.has(entry.paper.id);
        const active = entry.paper.id === nodeId || activeEdge?.source === entry.paper.id || activeEdge?.target === entry.paper.id || onPath;
        entry.group.setAttribute("transform", `translate(${x} ${y})`);
        entry.group.setAttribute("aria-pressed", String(Boolean(active)));
        entry.circle.setAttribute("r", entry.screen.radius);
        entry.circle.setAttribute("fill", `url(#${id}-${active ? "active" : entry.kind})`);
        entry.circle.setAttribute("stroke", active ? "#a65229" : entry.kind === "external" ? "#576b7e" : "#255c77");
        entry.circle.setAttribute("stroke-dasharray", entry.kind === "external" ? "4 2" : "none");
        entry.halo.setAttribute("r", entry.screen.radius + 4);
        entry.rank.setAttribute("font-size", clamp(entry.screen.radius * .85, 11, 16));
        const hovered = entry.paper.id === hoveredNodeId || entry.paper.id === focusedNodeId;
        const overview = nodeId == null && edgeId == null && !hasPath &&
          entry.paper.rank > 0 && entry.paper.rank <= (view.width < 600 ? 1 : 3);
        entry.priority = hovered ? 3 : active ? 2 : overview ? 1 : 0;
        entry.title.setAttribute("visibility", "hidden");
        entry.title.classList.toggle("is-active", Boolean(active));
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

      for (const { edge, source, target, group, hit, line } of edges) {
        const a = source.screen, b = target.screen;
        const shape = citationPath(
          a,
          b,
          edge.source === edge.target,
          String(edge.source) < String(edge.target) ? 1 : -1,
        );
        const onPathEdge = pathEdges.has(edge.id);
        const active = edge.id === edgeId || onPathEdge;
        group.setAttribute("aria-pressed", String(active));
        hit.setAttribute("d", shape);
        line.setAttribute("d", shape);
        const outgoing = !hasPath && nodeId != null && edge.source === nodeId;
        const incoming = !hasPath && nodeId != null && edge.target === nodeId;
        group.dataset.relation = outgoing && incoming ? "self" : outgoing ? "outgoing" : incoming ? "incoming" : "";
        const related = incoming || outgoing;
        const dim = !related && !active && (nodeId != null || edgeId != null || hasPath);
        const depth = clamp((a.depth + b.depth) / 4 + .5, 0, 1);
        line.setAttribute("stroke-width", active ? 3 : related ? 2.2 : 1.25 + .55 * depth);
        line.setAttribute("opacity", dim ? .19 : active || related ? 1 : .64 + .29 * depth);
      }
    }

    function scheduleDraw() {
      if (pendingFrame || destroyed) return;
      pendingFrame = requestAnimationFrame(() => { pendingFrame = 0; draw(); });
    }

    function rotate(horizontal, vertical) {
      rotated = true;
      yaw += horizontal;
      pitch = clamp(pitch + vertical, -Math.PI / 2 + .02, Math.PI / 2 - .02);
      scheduleDraw();
    }

    function setZoom(value) {
      if (destroyed) return;
      if (!Number.isFinite(value)) {
        throw new TypeError("缩放值必须是有限数值");
      }
      zoom = clamp(value, minimumZoom, maximumZoom);
      onZoom(zoom);
      scheduleDraw();
    }

    svg.addEventListener("keydown", (event) => {
      const steps = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.14], ArrowDown: [0, .14] };
      if (event.target !== svg || !(event.key in steps)) return;
      event.preventDefault();
      rotate(...steps[event.key]);
    }, { signal });
    svg.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return;
      setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false, signal });
    svg.addEventListener("pointerdown", (event) => {
      if (pointer || event.button !== 0 || event.target.closest("[role=button]")) return;
      event.preventDefault();
      svg.focus({ preventScroll: true });
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("is-dragging");
    }, { signal });
    // Cancel only native gestures that start on the rotating surface. A fling
    // otherwise suppresses the next tap in Chromium even after pointerup.
    svg.addEventListener("touchstart", (event) => {
      if (pointer && event.cancelable) event.preventDefault();
    }, { passive: false, signal });
    svg.addEventListener("pointermove", (event) => {
      if (pointer?.id !== event.pointerId) return;
      rotate((event.clientX - pointer.x) * .008, (event.clientY - pointer.y) * .008);
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    }, { signal });
    function release(event) {
      if (pointer?.id !== event.pointerId) return;
      pointer = null;
      svg.classList.remove("is-dragging");
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    }
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(name, release, { signal });

    host.replaceChildren(svg);
    resize();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(svg);
    if (!observer) window.addEventListener?.("resize", resize, { signal });
    return {
      setSelection(nextNode, nextEdge, nextPathNodes = [], nextPathEdges = []) {
        if (destroyed) return;
        nodeId = nextNode;
        edgeId = nextEdge;
        pathNodes = new Set(Array.isArray(nextPathNodes) ? nextPathNodes : []);
        pathEdges = new Set(Array.isArray(nextPathEdges) ? nextPathEdges : []);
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
        cancelAnimationFrame(pendingFrame);
        pendingFrame = 0;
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
