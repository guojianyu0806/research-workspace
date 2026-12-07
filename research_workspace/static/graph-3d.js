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

  function action(element, label, activate) {
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    element.setAttribute("aria-label", label);
    element.append(svgElement("title", {}, label));
    element.addEventListener("click", activate);
    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
    return element;
  }

  function mount(host, { graph, onNode, onEdge, onZoom }) {
    const positions = graph.scene.positions;
    if (!graph.nodes.every(({ id }) => Array.isArray(positions[id]) &&
      positions[id].length === 3 && positions[id].every((axis) => Number.isFinite(axis) && Math.abs(axis) <= 1))) {
      throw new Error("三维布局坐标不完整");
    }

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
    svg.append(defs, floor, edgeLayer, nodeLayer);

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

    for (const [kind, color] of [["edge", "#68869b"], ["active-edge", "#b6682d"]]) {
      const arrow = svgElement("marker", {
        id: `${id}-${kind}`, viewBox: "0 0 10 10", refX: 9, refY: 5,
        markerWidth: 7, markerHeight: 7, markerUnits: "userSpaceOnUse", orient: "auto",
      });
      arrow.append(svgElement("path", { d: "M1 1 L9 5 L1 9 Z", fill: color }));
      defs.append(arrow);
    }

    const grid = [];
    for (let index = -4; index <= 4; index += 1) {
      const axis = index * .27;
      grid.push([[-1.08, -1.07, axis], [1.08, -1.07, axis]]);
      grid.push([[axis, -1.07, -1.08], [axis, -1.07, 1.08]]);
    }
    const gridLines = grid.map(() => svgElement("line", { stroke: "#8fa8bb", opacity: ".22" }));
    floor.append(...gridLines);

    const peak = graph.nodes.reduce((best, paper) => Math.max(best, Number(paper.pagerank) || 0), .001);
    const nodes = new Map(graph.nodes.map((paper) => {
      const kind = paper.kind === "external_metadata" ? "external" : "local";
      const group = action(svgElement("g", { class: "ex-spatial-node" }), paper.title, () => onNode(paper.id));
      const circle = svgElement("circle", { class: "ex-spatial-ball", "stroke-width": "1.25" });
      const rank = svgElement("text", {
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle", dy: ".34em",
        fill: "#102d40", "font-weight": "700",
      }, paper.rank == null ? "" : String(paper.rank));
      const characters = Array.from(paper.title);
      const shortTitle = characters.length > 30 ? characters.slice(0, 29).join("") + "…" : paper.title;
      const title = svgElement("text", {
        "aria-hidden": "true", "pointer-events": "none", "text-anchor": "middle",
        fill: "#203d53", stroke: "#f5f9fc", "stroke-width": "3", "paint-order": "stroke",
        "font-size": "13", "font-weight": "600",
      }, shortTitle);
      group.dataset.nodeId = paper.id;
      group.append(circle, rank, title);
      nodeLayer.append(group);
      const radius = 12 + 16 * Math.sqrt((Number(paper.pagerank) || 0) / peak);
      return [paper.id, { paper, point: positions[paper.id], kind, group, circle, rank, title, radius }];
    }));

    const edges = graph.edges.filter((edge) => nodes.has(edge.source) && nodes.has(edge.target)).map((edge) => {
      const source = nodes.get(edge.source);
      const target = nodes.get(edge.target);
      const label = `查看引用依据：${source.paper.title} → ${target.paper.title}`;
      const group = action(svgElement("g", { class: "ex-spatial-edge" }), label, () => onEdge(edge));
      const hit = svgElement("path", { class: "ex-spatial-edge-hit", stroke: "transparent", "stroke-width": "14", fill: "none" });
      const line = svgElement("path", { class: "ex-spatial-edge-line", fill: "none", "pointer-events": "none" });
      group.dataset.edgeId = edge.id;
      group.append(hit, line);
      edgeLayer.append(group);
      return { edge, source, target, group, hit, line };
    });

    let yaw = startYaw, pitch = startPitch, zoom = 1;
    let nodeId = null, edgeId = null;
    let pointer = null, pendingFrame = 0, destroyed = false;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

    function draw() {
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      function project([x, y, z]) {
        const horizontal = x * cy - z * sy;
        const rotatedDepth = x * sy + z * cy;
        const vertical = y * cp - rotatedDepth * sp;
        const depth = y * sp + rotatedDepth * cp;
        const scale = 4.5 / (4.5 - depth);
        return { x: width / 2 + horizontal * scale * 193 * zoom, y: height / 2 - vertical * scale * 193 * zoom, depth, scale };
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
        entry.title.setAttribute("y", entry.screen.radius + 17);
        entry.title.setAttribute("visibility", active || (!nodeId && !edgeId && Number(entry.paper.rank) === 1) ? "visible" : "hidden");
        return entry;
      });

      // Keep keyboard focus stable even if camera movement changes the paint order.
      const depthOrder = projected.sort((a, b) => a.screen.depth - b.screen.depth);
      if (!nodeLayer.contains(document.activeElement)) {
        for (const { group } of depthOrder) nodeLayer.append(group);
      }

      for (const { edge, source, target, group, hit, line } of edges) {
        const a = source.screen, b = target.screen;
        const distance = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const dx = (b.x - a.x) / distance, dy = (b.y - a.y) / distance;
        const start = Math.min(a.radius, distance * .35);
        const end = Math.min(b.radius + 4, distance * .35);
        const curve = Math.min(14, distance * .12);
        const shape = `M ${a.x + dx * start} ${a.y + dy * start} Q ${(a.x + b.x) / 2 - dy * curve} ${(a.y + b.y) / 2 + dx * curve} ${b.x - dx * end} ${b.y - dy * end}`;
        const active = edge.id === edgeId;
        group.setAttribute("aria-pressed", String(active));
        hit.setAttribute("d", shape);
        line.setAttribute("d", shape);
        line.setAttribute("stroke", active ? "#b6682d" : "#68869b");
        line.setAttribute("stroke-width", active ? "2.8" : "1.3");
        line.setAttribute("opacity", active ? "1" : nodeId && edge.source !== nodeId && edge.target !== nodeId ? ".33" : ".76");
        line.setAttribute("marker-end", `url(#${id}-${active ? "active-edge" : "edge"})`);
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
      zoom = clamp(value, minimumZoom, maximumZoom);
      onZoom(zoom);
      scheduleDraw();
    }

    svg.addEventListener("keydown", (event) => {
      const steps = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.14], ArrowDown: [0, .14] };
      if (event.target !== svg || !(event.key in steps)) return;
      event.preventDefault();
      rotate(...steps[event.key]);
    });
    svg.addEventListener("wheel", (event) => {
      event.preventDefault();
      setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    svg.addEventListener("pointerdown", (event) => {
      if (pointer || event.button !== 0 || event.target.closest("[role=button]")) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("is-dragging");
    });
    svg.addEventListener("pointermove", (event) => {
      if (pointer?.id !== event.pointerId) return;
      rotate((event.clientX - pointer.x) * .008, (event.clientY - pointer.y) * .008);
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    });
    function release(event) {
      if (pointer?.id !== event.pointerId) return;
      pointer = null;
      svg.classList.remove("is-dragging");
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    }
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(name, release);

    host.replaceChildren(svg);
    draw();
    return {
      setSelection(nextNode, nextEdge) { nodeId = nextNode; edgeId = nextEdge; scheduleDraw(); },
      setZoom,
      reset() { yaw = startYaw; pitch = startPitch; setZoom(1); },
      destroy() { destroyed = true; cancelAnimationFrame(pendingFrame); svg.remove(); },
    };
  }

  window.ResearchGraph3D = Object.freeze({ mount });
})();
