/**
 * Feishu-style visual relation canvas: drag nodes, pull arrows, unavailable states.
 */
(function (global) {
  const NODE_W = 168;
  const NODE_H = 112;

  function defaultPos(i, canvasW) {
    const cols = Math.max(2, Math.floor((canvasW - 40) / 200));
    const col = i % cols;
    const row = Math.floor(i / cols);
    return { x: 28 + col * 200, y: 28 + row * 140 };
  }

  function portCenter(el, side) {
    const canvas = el.closest(".rel-canvas");
    const cr = canvas.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const y = r.top - cr.top + r.height / 2 + canvas.scrollTop;
    if (side === "out") return { x: r.right - cr.left + canvas.scrollLeft - 2, y };
    return { x: r.left - cr.left + canvas.scrollLeft + 2, y };
  }

  function edgePath(x1, y1, x2, y2) {
    const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function typeLabel(type) {
    const t = global.DetroitEvidence?.EDGE_TYPES?.find((x) => x.id === type);
    return t ? t.label.split("·")[0].trim() : type;
  }

  let activeAbort = null;

  function bind(root) {
    const EV = global.DetroitEvidence;
    if (!EV || !root) return;

    if (activeAbort) activeAbort.abort();
    activeAbort = new AbortController();
    const { signal } = activeAbort;

    const canvas = root.querySelector("#rel-canvas");
    const svg = root.querySelector("#rel-edges-svg");
    const tempSvg = root.querySelector("#rel-temp-svg");
    const nodesLayer = root.querySelector(".rel-canvas__nodes");
    const typeSel = root.querySelector("#rel-type");
    const statusEl = root.querySelector("#rel-canvas-status");
    if (!canvas || !svg || !nodesLayer) return;

    const clips = EV.getClips();
    const edges = EV.getEdges();
    const layout = { ...EV.getLayout() };
    const edgeFull = edges.length >= EV.EDGE_MAX;
    const tutRel =
      document.body.classList.contains("is-tut-guide") &&
      document.body.dataset.tutIsolate === "reltree";
    const viewW = canvas.clientWidth || 720;
    const viewH = canvas.clientHeight || 400;

    clips.forEach((c, i) => {
      if (!layout[c.clipId]) {
        layout[c.clipId] = defaultPos(i, viewW);
      }
      // Tutorial: drag any off-screen / NaN coords back into the first viewport
      if (tutRel) {
        const p = layout[c.clipId];
        const x = Number(p?.x);
        const y = Number(p?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > viewW - 40 || y > viewH - 40) {
          layout[c.clipId] = defaultPos(i, viewW);
        }
      }
      const node = canvas.querySelector(`.rel-vnode[data-clip-id="${CSS.escape(c.clipId)}"]`);
      if (!node) return;
      node.style.left = `${layout[c.clipId].x}px`;
      node.style.top = `${layout[c.clipId].y}px`;
      node.classList.toggle("is-link-disabled", edgeFull);

      const port = node.querySelector(".rel-vnode__port");
      if (port) {
        port.classList.toggle("is-disabled", edgeFull);
        port.disabled = edgeFull;
        port.title = edgeFull ? "边数已满，连接不可用" : "按住拖出箭头，连到其他节点";
        port.setAttribute("aria-disabled", edgeFull ? "true" : "false");
      }

      const jump = node.querySelector("[data-action='clip-jump']");
      if (jump && !c.articleId) {
        jump.disabled = true;
        jump.classList.add("is-disabled");
        jump.title = "无原文锚点，回跳不可用";
        node.classList.add("is-no-anchor");
      }
    });
    EV.setLayout(layout);

    function fitSurface() {
      let maxX = canvas.clientWidth;
      let maxY = canvas.clientHeight;
      Object.values(layout).forEach((p) => {
        maxX = Math.max(maxX, (p.x || 0) + NODE_W + 48);
        maxY = Math.max(maxY, (p.y || 0) + NODE_H + 48);
      });
      nodesLayer.style.width = `${maxX}px`;
      nodesLayer.style.height = `${maxY}px`;
      [svg, tempSvg].forEach((s) => {
        if (!s) return;
        s.setAttribute("width", String(maxX));
        s.setAttribute("height", String(maxY));
        s.style.width = `${maxX}px`;
        s.style.height = `${maxY}px`;
      });
    }

    function setStatus(msg, kind) {
      if (!statusEl) return;
      statusEl.textContent = msg || "";
      statusEl.dataset.kind = kind || "";
    }

    function redrawEdges() {
      fitSurface();
      const latest = EV.getEdges();
      svg.innerHTML = `<defs>
        <marker id="rel-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill="#5ec8ff"></path>
        </marker>
      </defs>`;

      latest.forEach((e) => {
        const fromEl = canvas.querySelector(`.rel-vnode[data-clip-id="${CSS.escape(e.from)}"]`);
        const toEl = canvas.querySelector(`.rel-vnode[data-clip-id="${CSS.escape(e.to)}"]`);
        if (!fromEl || !toEl) return;
        const a = portCenter(fromEl, "out");
        const b = portCenter(toEl, "in");
        const d = edgePath(a.x, a.y, b.x, b.y);

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", d);
        path.setAttribute(
          "class",
          `rel-edge-line ${e.provenance === "model_suggested" ? "is-suggested" : ""}`
        );
        path.setAttribute("marker-end", "url(#rel-arrow)");

        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2 - 10;
        const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
        label.setAttribute("x", String(midX));
        label.setAttribute("y", String(midY));
        label.setAttribute("class", "rel-edge-label");
        label.textContent = typeLabel(e.type);

        const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
        hit.setAttribute("d", d);
        hit.setAttribute("class", "rel-edge-hit");
        hit.dataset.edgeId = e.edgeId;
        hit.addEventListener(
          "click",
          (ev) => {
            ev.stopPropagation();
            if (window.confirm(`删除关系「${typeLabel(e.type)}」？`)) {
              EV.removeEdge(e.edgeId);
              global.dispatchEvent(new CustomEvent("detroit-reltree-changed"));
            }
          },
          { signal }
        );

        svg.appendChild(path);
        svg.appendChild(hit);
        svg.appendChild(label);
      });
    }

    redrawEdges();

    let moving = null;
    let linking = null;

    function clearDropStates() {
      canvas.querySelectorAll(".rel-vnode").forEach((n) => {
        n.classList.remove("is-drop-ok", "is-drop-bad", "is-unavailable");
      });
    }

    canvas.querySelectorAll(".rel-vnode").forEach((node) => {
      const head = node.querySelector(".rel-vnode__drag");
      if (!head) return;
      head.addEventListener(
        "pointerdown",
        (ev) => {
          if (ev.button !== 0 || linking) return;
          if (ev.target.closest(".rel-vnode__port")) return;
          ev.preventDefault();
          const id = node.getAttribute("data-clip-id");
          const start = layout[id] || { x: 0, y: 0 };
          moving = {
            id,
            node,
            ox: ev.clientX,
            oy: ev.clientY,
            sx: start.x,
            sy: start.y,
          };
          node.classList.add("is-dragging");
          try {
            head.setPointerCapture(ev.pointerId);
          } catch {
            /* ignore */
          }
        },
        { signal }
      );
    });

    function updateTemp(ev) {
      if (!linking || !tempSvg) return;
      const cr = canvas.getBoundingClientRect();
      const x2 = ev.clientX - cr.left + canvas.scrollLeft;
      const y2 = ev.clientY - cr.top + canvas.scrollTop;
      const { x1, y1 } = linking;
      tempSvg.innerHTML = `<path d="${edgePath(x1, y1, x2, y2)}" class="rel-edge-temp" marker-end="url(#rel-arrow)" />`;

      const type = typeSel?.value || "supports";
      clearDropStates();
      canvas.querySelectorAll(".rel-vnode").forEach((n) => {
        const to = n.getAttribute("data-clip-id");
        if (to === linking.from) {
          n.classList.add("is-unavailable");
          return;
        }
        const check = EV.canAddEdge({ from: linking.from, to, type });
        if (check.ok) n.classList.add("is-drop-ok");
        else n.classList.add("is-drop-bad", "is-unavailable");
      });
    }

    function onPointerMove(ev) {
      if (moving) {
        const x = Math.max(8, moving.sx + (ev.clientX - moving.ox));
        const y = Math.max(8, moving.sy + (ev.clientY - moving.oy));
        layout[moving.id] = { x, y };
        moving.node.style.left = `${x}px`;
        moving.node.style.top = `${y}px`;
        redrawEdges();
        return;
      }
      if (linking) updateTemp(ev);
    }

    function endMove() {
      if (!moving) return;
      moving.node.classList.remove("is-dragging");
      EV.setLayout(layout);
      moving = null;
      redrawEdges();
    }

    function endLink(ev) {
      if (!linking) return;
      const type = typeSel?.value || "supports";
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = el?.closest?.(".rel-vnode");
      const to = target?.getAttribute("data-clip-id");
      const check = EV.canAddEdge({ from: linking.from, to, type });
      if (tempSvg) tempSvg.innerHTML = "";
      clearDropStates();
      canvas.classList.remove("is-linking");
      const from = linking.from;
      linking = null;

      if (!to) {
        setStatus("已取消连线", "");
        return;
      }
      if (!check.ok) {
        setStatus(`不可用：${check.label || check.reason}`, "bad");
        target?.classList.add("is-flash-bad");
        setTimeout(() => target?.classList.remove("is-flash-bad"), 450);
        return;
      }
      const result = EV.addEdge({ from, to, type, provenance: "user_asserted" });
      if (!result.ok) {
        setStatus(`不可用：${result.label || result.reason}`, "bad");
        return;
      }
      setStatus(`已添加 ${typeLabel(type)}`, "ok");
      global.dispatchEvent(new CustomEvent("detroit-reltree-changed"));
    }

    canvas.querySelectorAll(".rel-vnode__port").forEach((port) => {
      port.addEventListener(
        "pointerdown",
        (ev) => {
          if (ev.button !== 0) return;
          if (port.classList.contains("is-disabled") || port.disabled || edgeFull) {
            setStatus("边数已满，连接不可用", "bad");
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          const node = port.closest(".rel-vnode");
          const from = node.getAttribute("data-clip-id");
          const p = portCenter(node, "out");
          linking = { from, x1: p.x, y1: p.y };
          try {
            port.setPointerCapture(ev.pointerId);
          } catch {
            /* ignore */
          }
          setStatus(`拖到目标节点松开 · 类型 ${typeLabel(typeSel?.value || "supports")}`, "ok");
          canvas.classList.add("is-linking");
        },
        { signal }
      );
    });

    document.addEventListener("pointermove", onPointerMove, { signal });
    document.addEventListener(
      "pointerup",
      (ev) => {
        if (linking) endLink(ev);
        else endMove();
      },
      { signal }
    );
    document.addEventListener(
      "pointercancel",
      (ev) => {
        if (linking) endLink(ev);
        else endMove();
      },
      { signal }
    );

    typeSel?.addEventListener(
      "change",
      () => {
        const t = typeSel.value;
        const allowed = EV.isValidEdgeType(t);
        typeSel.classList.toggle("is-disabled", !allowed);
        if (edgeFull) {
          setStatus(`边数已满（${edges.length}/${EV.EDGE_MAX}），关系选择不可用`, "bad");
          return;
        }
        setStatus(
          allowed
            ? `当前关系：${typeLabel(t)} · 从圆点拖出箭头`
            : "关系类型不可用",
          allowed ? "ok" : "bad"
        );
      },
      { signal }
    );

    setStatus(
      edgeFull
        ? `边数已满（${edges.length}/${EV.EDGE_MAX}），连接口已禁用`
        : `拖节点改位 · 从右侧圆点拉箭头 · ${edges.length}/${EV.EDGE_MAX}`,
      edgeFull ? "bad" : "ok"
    );
  }

  global.DetroitRelTree = { bind };
})(typeof window !== "undefined" ? window : globalThis);
