(() => {
  "use strict";

  const namespace = "http://www.w3.org/2000/svg";
  const width = 800, height = 540;
  const startYaw = .50, startPitch = -.28;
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

    const sceneRadius = graph.nodes.reduce(
      (best, paper) => Math.max(best, Math.hypot(...positions[paper.id])),
      0,
    );
    const projectedRadius = sceneRadius > 0
      ? sceneRadius * 4.5 / Math.sqrt(4.5 * 4.5 - sceneRadius * sceneRadius)
      : 0;
    const pixelsPerUnit = projectedRadius > 0
      ? Math.min(193, (height / 2 - 85) / projectedRadius)
      : 193;

    const id = `citation-scene-${++sceneSequence}`;
    const svg = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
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

    const gradients = {
      local: ["#f3feff", "#61a8c5", "#164563"],
      external: ["#f6f8fa", "#a5b4c2", "#536575"],
      active: ["#fff7d5", "#ecad5b", "#a3522a"],
    };
    for (const [kind, colors] of Object.entries(gradients)) {
      const gradient = svgElement("radialGradient", { id: `${id}-${kind}`, cx: "34%", cy: "27%", r: "72%" });
      [0, 44, 100].forEach((offset, index) => {
        gradient.append(svgElement("stop", { offset: `${offset}%`, "stop-color": colors[index] }));
      });
      defs.append(gradient);
    }

    const grid = [];
    for (let index = -4; index <= 4; index += 1) {
      const axis = index * .27;
      grid.push([[-1.08, -1.07, axis], [1.08, -1.07, axis]]);
      grid.push([[axis, -1.07, -1.08], [axis, -1.07, 1.08]]);
    }
    const gridLines = grid.map(() => svgElement("line", { stroke: "#8fa8bb", opacity: ".22" }));
    floor.append(...gridLines);

    const peak = graph.nodes.reduce((best, paper) => Math.max(best, safePageRank(paper.pagerank)), .001);
    const nodes = new Map(graph.nodes.map((paper) => {
      const kind = paper.kind === "external_metadata" ? "external" : "local";
      const group = action(svgElement("g", { class: "ex-spatial-node" }), paper.title, () => onNode(paper.id), signal);
      const circle = svgElement("circle", { class: "ex-spatial-ball", "stroke-width": "1.25" });
      const rank = svgElement("text", {
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle", dy: ".34em",
        fill: "#102d40", "font-weight": "700",
      }, paper.rank == null ? "" : String(paper.rank));
      const characters = Array.from(paper.title);
      const shortTitle = characters.length > 30 ? characters.slice(0, 29).join("") + "…" : paper.title;
      const title = svgElement("text", {
        class: "ex-spatial-label",
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle",
        fill: "#203d53", stroke: "#f5f9fc", "stroke-width": "3", "paint-order": "stroke",
        "font-size": "13", "font-weight": "600", visibility: "hidden",
      }, shortTitle);
      group.dataset.nodeId = paper.id;
      group.append(circle, rank);
      nodeLayer.append(group);
      labelLayer.append(title);
      const radius = 12 + 16 * Math.sqrt(safePageRank(paper.pagerank) / peak);
      return [paper.id, { paper, point: positions[paper.id], kind, group, circle, rank, title, radius }];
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
        markerWidth: 7, markerHeight: 7, markerUnits: "userSpaceOnUse", orient: "auto",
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
    let hoveredNodeId = null, focusedNodeId = null;
    let pointer = null, pendingFrame = 0, destroyed = false;
    let paintedOrder = [...nodes.values()];
    let paintedLabelOrder = [...nodes.values()];
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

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
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      function project([x, y, z]) {
        const horizontal = x * cy - z * sy;
        const rotatedDepth = x * sy + z * cy;
        const vertical = y * cp - rotatedDepth * sp;
        const depth = y * sp + rotatedDepth * cp;
        const scale = 4.5 / (4.5 - depth);
        return { x: width / 2 + horizontal * scale * pixelsPerUnit * zoom, y: height / 2 - vertical * scale * pixelsPerUnit * zoom, depth, scale };
      }
      grid.forEach(([from, to], index) => {
        const a = project(from), b = project(to), line = gridLines[index];
        line.setAttribute("x1", a.x); line.setAttribute("y1", a.y);
        line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
      });

      const activeEdge = edges.find(({ edge }) => edge.id === edgeId)?.edge;
      const projected = [...nodes.values()].map((entry) => {
        entry.screen = project(entry.point);
        const { x, y, scale } = entry.screen;
        const active = entry.paper.id === nodeId || activeEdge?.source === entry.paper.id || activeEdge?.target === entry.paper.id;
        entry.screen.radius = clamp(entry.radius * scale * Math.sqrt(zoom), 11, 51);
        entry.group.setAttribute("transform", `translate(${x} ${y})`);
        entry.group.setAttribute("aria-pressed", String(Boolean(active)));
        entry.circle.setAttribute("r", entry.screen.radius);
        entry.circle.setAttribute("fill", `url(#${id}-${active ? "active" : entry.kind})`);
        entry.circle.setAttribute("stroke", active ? "#a65229" : entry.kind === "external" ? "#576b7e" : "#255c77");
        entry.circle.setAttribute("stroke-dasharray", entry.kind === "external" ? "4 2" : "none");
        entry.rank.setAttribute("font-size", clamp(entry.screen.radius, 11, 15));
        const hovered = entry.paper.id === hoveredNodeId || entry.paper.id === focusedNodeId;
        const defaultVisible = nodeId == null && edgeId == null && Number(entry.paper.rank) === 1;
        entry.title.setAttribute("x", x);
        entry.title.setAttribute("y", y + entry.screen.radius + 17);
        entry.title.setAttribute("visibility", active || hovered || defaultVisible ? "visible" : "hidden");
        entry.title.classList.toggle("is-active", Boolean(active));
        entry.title.classList.toggle("is-hovered", hovered);
        return entry;
      });

      // Keep keyboard focus stable while navigating nodes; re-sort when order changes and nodes are unfocused.
      const depthOrder = [...projected].sort((a, b) =>
        a.screen.depth - b.screen.depth ||
        (String(a.paper.id) < String(b.paper.id) ? -1 : String(a.paper.id) > String(b.paper.id) ? 1 : 0)
      );
      const orderChanged = depthOrder.some((entry, index) => entry !== paintedOrder[index]);
      if (orderChanged && !nodeLayer.contains(document.activeElement)) {
        for (const { group } of depthOrder) nodeLayer.append(group);
        paintedOrder = depthOrder;
      }

      // Labels do not hold keyboard focus and stay painted above all spheres in depth order.
      const labelOrderChanged = depthOrder.some((entry, index) => entry !== paintedLabelOrder[index]);
      if (labelOrderChanged) {
        for (const { title } of depthOrder) labelLayer.append(title);
        paintedLabelOrder = depthOrder;
      }

      for (const { edge, source, target, group, hit, line } of edges) {
        const a = source.screen, b = target.screen;
        const shape = citationPath(
          a,
          b,
          edge.source === edge.target,
          String(edge.source) < String(edge.target) ? 1 : -1,
        );
        const active = edge.id === edgeId;
        group.setAttribute("aria-pressed", String(active));
        hit.setAttribute("d", shape);
        line.setAttribute("d", shape);
        line.setAttribute("stroke-width", active ? "2.8" : "1.3");
        line.setAttribute("opacity", active ? "1" : nodeId && edge.source !== nodeId && edge.target !== nodeId ? ".33" : ".76");
      }
    }

    function scheduleDraw() {
      if (pendingFrame || destroyed) return;
      pendingFrame = requestAnimationFrame(() => { pendingFrame = 0; draw(); });
    }

    function rotate(horizontal, vertical) {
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
    draw();
    return {
      setSelection(nextNode, nextEdge) {
        if (destroyed) return;
        nodeId = nextNode;
        edgeId = nextEdge;
        scheduleDraw();
      },
      setZoom,
      reset() {
        if (destroyed) return;
        yaw = startYaw;
        pitch = startPitch;
        setZoom(1);
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        cancelAnimationFrame(pendingFrame);
        pendingFrame = 0;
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
