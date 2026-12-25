"""Executable frontend contracts for National Finals 3D graph, radar controls & CSS isolation."""
from __future__ import annotations

import json
from pathlib import Path
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "research_workspace" / "static"
NODE = shutil.which("node")
SUBPROCESS_KWARGS = {
    "capture_output": True,
    "text": True,
    "encoding": "utf-8",
    "errors": "replace",
    "timeout": 15,
    "check": False,
}


def _strip_css_comments(css: str) -> str:
    return re.sub(r"/\*[\s\S]*?\*/", "", css)


def _extract_css_rules(css: str) -> list[tuple[list[str], str, list[str]]]:
    """Return (selectors, declaration_body, active_at_rules) for non-keyframe CSS rules."""
    clean = _strip_css_comments(css)
    rules: list[tuple[list[str], str, list[str]]] = []
    at_stack: list[str] = []
    in_keyframes_depth: int | None = None
    i = 0
    n = len(clean)
    buf: list[str] = []

    def split_selectors(header: str) -> list[str]:
        parts: list[str] = []
        paren = 0
        bracket = 0
        cur: list[str] = []
        for ch in header:
            if ch == "(":
                paren += 1
            elif ch == ")":
                paren -= 1
            elif ch == "[":
                bracket += 1
            elif ch == "]":
                bracket -= 1
            if ch == "," and paren == 0 and bracket == 0:
                text = "".join(cur).strip()
                if text:
                    parts.append(text)
                cur.clear()
            else:
                cur.append(ch)
        tail = "".join(cur).strip()
        if tail:
            parts.append(tail)
        return parts

    while i < n:
        ch = clean[i]
        if ch == "{":
            header = "".join(buf).strip()
            buf.clear()
            if header.startswith("@keyframes"):
                in_keyframes_depth = len(at_stack)
                at_stack.append(header)
                i += 1
            elif header.startswith("@"):
                at_stack.append(header)
                i += 1
            elif in_keyframes_depth is not None:
                depth = 1
                i += 1
                while i < n and depth > 0:
                    if clean[i] == "{":
                        depth += 1
                    elif clean[i] == "}":
                        depth -= 1
                    i += 1
            else:
                depth = 1
                start = i + 1
                i += 1
                while i < n and depth > 0:
                    if clean[i] == "{":
                        depth += 1
                    elif clean[i] == "}":
                        depth -= 1
                    i += 1
                body = clean[start : i - 1].strip()
                rules.append((split_selectors(header), body, list(at_stack)))
        elif ch == "}":
            buf.clear()
            if at_stack:
                at_stack.pop()
                if in_keyframes_depth is not None and len(at_stack) == in_keyframes_depth:
                    in_keyframes_depth = None
            i += 1
        else:
            buf.append(ch)
            i += 1
    return rules


def _selector_stays_within_scope(selector: str, scope_prefix: str) -> bool:
    """Return True iff selector starts with exact scope_prefix and never escapes via top-level + or ~."""
    sel = selector.strip()
    if not sel.startswith(scope_prefix):
        return False
    pos = len(scope_prefix)
    n = len(sel)
    # Enforce exact class token boundary (reject `.rs-shell-other`).
    if pos < n and (sel[pos].isalnum() or sel[pos] in "-_"):
        return False

    # Walk past the entire first compound selector (handling balanced [...] and (...)).
    paren = 0
    bracket = 0
    in_quote: str | None = None
    while pos < n:
        ch = sel[pos]
        if in_quote is not None:
            if ch == "\\" and pos + 1 < n:
                pos += 2
                continue
            if ch == in_quote:
                in_quote = None
            pos += 1
            continue
        if ch in ("'", '"'):
            in_quote = ch
            pos += 1
            continue
        if ch == "(":
            paren += 1
            pos += 1
            continue
        if ch == ")":
            paren = max(0, paren - 1)
            pos += 1
            continue
        if ch == "[":
            bracket += 1
            pos += 1
            continue
        if ch == "]":
            bracket = max(0, bracket - 1)
            pos += 1
            continue
        if paren == 0 and bracket == 0 and (ch.isspace() or ch in ">+~"):
            break
        pos += 1

    # Skip whitespace to inspect the first top-level combinator after the scope root compound.
    while pos < n and sel[pos].isspace():
        pos += 1
    if pos >= n:
        return True
    # Top-level '+' or '~' selects siblings outside the scope root -> reject.
    if sel[pos] in "+~":
        return False
    return True


def _parse_css_declarations(body: str) -> list[tuple[str, str]]:
    decls: list[tuple[str, str]] = []
    for chunk in body.split(";"):
        if ":" not in chunk:
            continue
        prop, val = chunk.split(":", 1)
        prop = prop.strip().lower()
        val = val.strip()
        if prop and val:
            decls.append((prop, val))
    return decls


def _is_zero_css_length(token: str) -> bool:
    return bool(re.fullmatch(r"[+-]?0(?:\.0+)?(?:[a-z%]+)?", token, re.I))


def _is_nonzero_css_length(token: str) -> bool:
    m = re.fullmatch(r"([+-]?(?:\d+\.?\d*|\.\d+))(?:px|em|rem|ch|ex|vw|vh|vmin|vmax|pt|cm|mm|in|%)", token, re.I)
    return bool(m and float(m.group(1)) != 0.0)


def _css_time_to_ms(token: str) -> float | None:
    m = re.fullmatch(r"([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)", token, re.I)
    if not m:
        return None
    val = float(m.group(1))
    return val if m.group(2).lower() == "ms" else val * 1000.0


def _is_explicitly_transparent_color(text: str) -> bool:
    """True when a color token/expression explicitly specifies zero alpha (transparent)."""
    s = text.strip().lower()
    if re.search(r"\btransparent\b", s):
        return True
    # rgba(r, g, b, 0) / hsla(h, s, l, 0) / rgb(a)(r g b / 0) / hsl(a)(h s l / 0%)
    if re.search(r"\b(?:rgba|hsla)\s*\([^)]*,\s*0(?:\.0+)?%?\s*\)", s):
        return True
    if re.search(r"\b(?:rgba?|hsla?)\s*\([^)]*/\s*0(?:\.0+)?%?\s*\)", s):
        return True
    # #rgba (#0000) or #rrggbbaa (#00000000) with zero alpha channel
    if re.search(r"(?:^|[\s,])#[0-9a-f]{3}0(?:[\s,]|$)", s) or re.search(r"(?:^|[\s,])#[0-9a-f]{6}00(?:[\s,]|$)", s):
        return True
    return False


def _set_channel(
    resolved: dict[str, tuple[str, bool]],
    prop: str,
    val: str,
    important: bool,
) -> None:
    prev = resolved.get(prop)
    if prev is None or important or not prev[1]:
        resolved[prop] = (val, important)


def _decl_provides_focus_indicator(decls: list[tuple[str, str]]) -> bool:
    """True when effective declarations (honoring shorthand/longhand order & !important) render a visible indicator."""
    resolved: dict[str, tuple[str, bool]] = {}
    outline_styles = {"none", "hidden", "auto", "solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset"}
    outline_width_keywords = {"thin", "medium", "thick"}

    for prop, raw_val in decls:
        important = bool(re.search(r"!important\s*$", raw_val, flags=re.I))
        val = re.sub(r"\s*!important\s*$", "", raw_val, flags=re.I).strip()
        if prop == "outline":
            # Expand outline shorthand into longhand defaults then override with present tokens.
            width_tok, style_tok, color_parts = "medium", "none", []
            # Split preserving functional expressions like rgba(...) / var(...).
            tokens = re.findall(r"[a-z-]+\([^)]*\)|\S+", val, flags=re.I)
            for tok in tokens:
                low = tok.lower()
                if low in outline_styles:
                    style_tok = low
                elif low in outline_width_keywords or _is_zero_css_length(low) or _is_nonzero_css_length(low):
                    width_tok = low
                else:
                    color_parts.append(tok)
            _set_channel(resolved, "outline-width", width_tok, important)
            _set_channel(resolved, "outline-style", style_tok, important)
            _set_channel(resolved, "outline-color", " ".join(color_parts) if color_parts else "currentcolor", important)
        else:
            _set_channel(resolved, prop, val, important)

    eff = {k: v for k, (v, _) in resolved.items()}

    style = eff.get("outline-style", "").lower()
    width = eff.get("outline-width", "medium").lower()
    color = eff.get("outline-color", "currentcolor")
    if (
        style in (outline_styles - {"none", "hidden"})
        and not _is_zero_css_length(width)
        and not _is_explicitly_transparent_color(color)
    ):
        return True

    shadow_val = eff.get("box-shadow")
    if shadow_val and shadow_val.lower() != "none":
        layers: list[str] = []
        paren = 0
        cur: list[str] = []
        for ch in shadow_val:
            if ch == "(":
                paren += 1
            elif ch == ")":
                paren = max(0, paren - 1)
            if ch == "," and paren == 0:
                layers.append("".join(cur).strip())
                cur.clear()
            else:
                cur.append(ch)
        if cur:
            layers.append("".join(cur).strip())
        for layer in layers:
            if _is_explicitly_transparent_color(layer):
                continue
            without_funcs = re.sub(r"[a-z-]+\([^)]*\)", "", layer, flags=re.I)
            if any(_is_nonzero_css_length(tok) for tok in without_funcs.split()):
                return True
    return False


def _decl_suppresses_motion(decls: list[tuple[str, str]]) -> bool:
    """True when effective animation/transition longhands (after shorthand expansion) disable motion."""
    resolved: dict[str, tuple[str, bool]] = {}

    anim_keywords = {
        "ease", "linear", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end",
        "infinite", "normal", "reverse", "alternate", "alternate-reverse",
        "forwards", "backwards", "both", "running", "paused",
    }
    trans_keywords = {"ease", "linear", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end", "allow-discrete"}

    def expand_motion_shorthand(kind: str, val: str, important: bool) -> None:
        items = [part.strip() for part in val.split(",") if part.strip()]
        if not items:
            return
        names: list[str] = []
        durations: list[str] = []
        for item in items:
            if item.lower() == "none":
                names.append("none")
                durations.append("0s")
                continue
            tokens = re.findall(r"[a-z-]+\([^)]*\)|\S+", item, flags=re.I)
            times = [tok for tok in tokens if _css_time_to_ms(tok) is not None]
            # CSS shorthand grammar: the FIRST time token is always duration; default is 0s.
            durations.append(times[0] if times else "0s")
            keywords = anim_keywords if kind == "animation" else trans_keywords
            candidates = [
                tok
                for tok in tokens
                if _css_time_to_ms(tok) is None
                and "(" not in tok
                and tok.lower() not in keywords
                and not re.fullmatch(r"\d+(?:\.\d+)?", tok)
            ]
            # Per CSS Animations spec, `none` binds to animation-fill-mode when a custom-ident name is present.
            custom_idents = [tok for tok in candidates if tok.lower() != "none"]
            if custom_idents:
                names.append(custom_idents[-1])
            elif candidates:
                names.append("none")
            else:
                names.append("none" if kind == "animation" else "all")
        name_prop = "transition-property" if kind == "transition" else "animation-name"
        dur_prop = f"{kind}-duration"
        _set_channel(resolved, name_prop, ", ".join(names), important)
        _set_channel(resolved, dur_prop, ", ".join(durations), important)

    for prop, raw_val in decls:
        important = bool(re.search(r"!important\s*$", raw_val, flags=re.I))
        val = re.sub(r"\s*!important\s*$", "", raw_val, flags=re.I).strip()
        if prop in ("transition", "animation"):
            expand_motion_shorthand(prop, val, important)
        elif prop in ("transition-property", "transition-duration", "animation-name", "animation-duration"):
            _set_channel(resolved, prop, val, important)

    eff = {k: v for k, (v, _) in resolved.items()}

    def channel_suppressed(kind: str) -> bool:
        name_prop = "transition-property" if kind == "transition" else "animation-name"
        dur_prop = f"{kind}-duration"
        if name_prop not in eff and dur_prop not in eff:
            return False
        if name_prop in eff:
            names = [p.strip().lower() for p in eff[name_prop].split(",") if p.strip()]
            if names and all(n == "none" for n in names):
                return True
        if dur_prop in eff:
            durs = [p.strip() for p in eff[dur_prop].split(",") if p.strip()]
            if durs and all((ms := _css_time_to_ms(d)) is not None and ms <= 0.02 for d in durs):
                return True
        return False

    return channel_suppressed("transition") or channel_suppressed("animation")


def _extract_js_balanced_declaration(source: str, pattern: str) -> str:
    """Extract a JS declaration (e.g., `const fn = (...) => { ... };`) regardless of indentation."""
    match = re.search(pattern, source)
    assert match, f"Could not locate JS declaration matching {pattern!r}"
    brace_start = source.find("{", match.start())
    assert brace_start != -1, f"Missing opening brace for {pattern!r}"
    depth = 0
    i = brace_start
    in_string: str | None = None
    escaped = False
    while i < len(source):
        ch = source[i]
        if in_string is not None:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == in_string:
                in_string = None
        else:
            if ch in ("'", '"', "`"):
                in_string = ch
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = i + 1
                    while end < len(source) and source[end] in " \t":
                        end += 1
                    if end < len(source) and source[end] == ";":
                        end += 1
                    return source[match.start() : end]
        i += 1
    raise AssertionError(f"Unbalanced braces for {pattern!r}")


def test_css_contract_helpers_reject_escape_and_false_positive_cases():
    assert _selector_stays_within_scope(".rs-shell", ".rs-shell")
    assert _selector_stays_within_scope('.rs-shell[data-mode="x"] .child', ".rs-shell")
    assert _selector_stays_within_scope(".rs-shell:not(.disabled) > .btn", ".rs-shell")
    assert not _selector_stays_within_scope(".rs-shell-other .btn", ".rs-shell")
    assert not _selector_stays_within_scope(".rs-shell + .outside", ".rs-shell")
    assert not _selector_stays_within_scope('.rs-shell[data-mode="x"] + .outside', ".rs-shell")
    assert not _selector_stays_within_scope(".rs-shell:not(.disabled) ~ .outside", ".rs-shell")

    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: none; box-shadow: none;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 0px !important;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 0px solid red;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: medium none red;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 2px solid transparent;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 2px solid rgba(0 0 0 / 0);"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("box-shadow: 0 0 0 0 red;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("box-shadow: 0 0 0 3px rgba(0, 0, 0, 0);"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 2px solid red; outline: none;"))
    assert not _decl_provides_focus_indicator(_parse_css_declarations("outline: 2px solid red; outline-style: none;"))
    assert _decl_provides_focus_indicator(_parse_css_declarations("outline: 2px solid var(--primary);"))
    assert _decl_provides_focus_indicator(_parse_css_declarations("box-shadow: 0 0 0 3px rgba(49, 92, 230, 0.25);"))

    assert not _decl_suppresses_motion(_parse_css_declarations("transition: all 10s ease;"))
    assert not _decl_suppresses_motion(_parse_css_declarations("transition: all 10s ease 0s;"))
    assert not _decl_suppresses_motion(_parse_css_declarations("transition-duration: 0s, 10s;"))
    assert not _decl_suppresses_motion(_parse_css_declarations("transition: none; transition: all 200ms ease;"))
    assert not _decl_suppresses_motion(
        _parse_css_declarations("transition: none; transition-duration: 10s; transition-property: all;")
    )
    assert not _decl_suppresses_motion(
        _parse_css_declarations("animation: none; animation-name: pulse; animation-duration: 2s;")
    )
    assert not _decl_suppresses_motion(_parse_css_declarations("animation: none 2s pulse;"))
    assert not _decl_suppresses_motion(_parse_css_declarations("animation-duration: 20s;"))
    assert _decl_suppresses_motion(_parse_css_declarations("animation: none !important; transition: none !important;"))
    assert _decl_suppresses_motion(_parse_css_declarations("transition-duration: 0.01ms !important;"))
    assert _decl_suppresses_motion(_parse_css_declarations("transition: opacity 0ms ease 0ms, transform 0s;"))


def test_index_html_static_assets_exist_and_follow_cascade_order():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    css_links = re.findall(r'<link\s+rel="stylesheet"\s+href="(/static/[^"?]+)', html)
    js_links = re.findall(r'<script\s+defer\s+src="(/static/[^"?]+)', html)
    assert css_links and js_links
    for rel in [*css_links, *js_links]:
        asset = STATIC / rel.removeprefix("/static/")
        assert asset.is_file(), f"Missing static asset referenced in index.html: {rel}"

    assert css_links.index("/static/modern-theme.css") < css_links.index("/static/national-graph.css")
    assert css_links.index("/static/national-graph.css") < css_links.index("/static/national-research.css")
    assert css_links.index("/static/national-research.css") < css_links.index("/static/workspace-layout.css")
    assert js_links.index("/static/graph-3d.js") < js_links.index("/static/explore.js")


@pytest.mark.parametrize(
    ("filename", "scope_prefix", "required_tokens"),
    [
        (
            "national-graph.css",
            ".explore-graph",
            [
                "--spatial-edge-color",
                ".ex-spatial-edge-arrow",
                ".ex-spatial-labels",
                ".ex-spatial-label",
                ".ex-graph-view-switch",
                ".ex-graph-mode-button[data-graph-view]",
                ".ex-graph-mode-hint",
                ".ex-graph-3d",
                ".ex-graph-details",
                "max-width: 430px",
                "pointer: coarse",
                "prefers-reduced-motion: reduce",
                ":focus-visible",
            ],
        ),
        (
            "national-research.css",
            ".rs-shell",
            [
                "--nr-error",
                ".rs-citation",
                ".rs-stream-preview",
                ".rs-agent-trace",
                ".rs-radar-presets",
                ".rs-radar-quick-controls",
                ".rs-radar-step-button",
                "max-width: 430px",
                "pointer: coarse",
                "prefers-reduced-motion: reduce",
                ":focus-visible",
            ],
        ),
    ],
)
def test_national_css_static_scope_and_accessibility_contracts(filename, scope_prefix, required_tokens):
    """Static CSS contract check (comment-stripped); complements live browser verification."""
    css = (STATIC / filename).read_text(encoding="utf-8")
    clean = _strip_css_comments(css)
    assert clean.count("{") == clean.count("}")
    assert clean.count("(") == clean.count(")")
    assert clean.count("[") == clean.count("]")

    rules = _extract_css_rules(css)
    assert rules

    out_of_scope: list[str] = []
    focus_has_visual_ring = False
    reduced_motion_suppresses_motion = False

    for selectors, body, at_rules in rules:
        decls = _parse_css_declarations(body)
        in_reduced_motion = any("prefers-reduced-motion" in rule and "reduce" in rule for rule in at_rules)
        for sel in selectors:
            if not _selector_stays_within_scope(sel, scope_prefix):
                out_of_scope.append(sel)
            if ":focus-visible" in sel and _decl_provides_focus_indicator(decls):
                focus_has_visual_ring = True
        if in_reduced_motion and _decl_suppresses_motion(decls):
            reduced_motion_suppresses_motion = True

    assert out_of_scope == [], f"Out-of-scope or sibling-escaping selectors in {filename}: {out_of_scope}"
    assert focus_has_visual_ring, f"Expected actual non-none focus indicator declaration in {filename}"
    assert reduced_motion_suppresses_motion, f"Expected actual reduced-motion suppression declaration in {filename}"

    for token in required_tokens:
        assert token in clean, f"Missing required non-comment token {token!r} in {filename}"


def test_app_js_search_alias_note_uses_safe_text_node_rendering():
    """Verify app.js renders local_aliases through textContent-based element(), never innerHTML."""
    source = (STATIC / "app.js").read_text(encoding="utf-8")
    element_fn = _extract_js_balanced_declaration(source, r"function\s+element\s*\(")
    assert "textContent" in element_fn
    assert "innerHTML" not in element_fn
    assert "search-alias-note" in source
    assert 'meta.append(element("p", "search-alias-note"' in source


@pytest.mark.skipif(not NODE, reason="node executable not available")
@pytest.mark.parametrize("filename", ["graph-3d.js", "explore.js", "research.js", "examples.js", "app.js", "layout.js", "manage.js", "shell.js"])
def test_frontend_scripts_pass_node_syntax_check(filename):
    result = subprocess.run([NODE, "--check", str(STATIC / filename)], **SUBPROCESS_KWARGS)
    assert result.returncode == 0, result.stderr


@pytest.mark.skipif(not NODE, reason="node executable not available")
def test_graph_3d_runtime_geometry_labels_zoom_and_lifecycle():
    harness = r"""
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

class MockClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...names) { names.forEach((n) => this.set.add(n)); this.sync(); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); this.sync(); }
  toggle(name, force) {
    const next = force === undefined ? !this.set.has(name) : Boolean(force);
    if (next) this.set.add(name); else this.set.delete(name);
    this.sync();
    return next;
  }
  contains(name) { return this.set.has(name); }
  sync() { this.el.attributes.class = [...this.set].join(" "); }
}

class MockElement {
  constructor(tag) {
    this.tagName = tag;
    this.attributes = {};
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this.textContent = "";
    this.listeners = new Map();
    this.captures = new Set();
    this.classList = new MockClassList(this);
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes[name] = str;
    if (name === "class") {
      this.classList.set = new Set(str.split(/\s+/).filter(Boolean));
    }
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  append(...items) {
    for (const item of items) {
      if (item.parentNode) {
        const idx = item.parentNode.children.indexOf(item);
        if (idx >= 0) item.parentNode.children.splice(idx, 1);
      }
      item.parentNode = this;
      this.children.push(item);
    }
  }
  replaceChildren(...items) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...items);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  closest(selector) {
    if (selector === "[role=button]") {
      let cur = this;
      while (cur) {
        if (cur.getAttribute("role") === "button") return cur;
        cur = cur.parentNode;
      }
    }
    return null;
  }
  addEventListener(type, fn, opts) {
    if (opts && opts.signal && opts.signal.aborted) return;
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    if (opts && opts.signal) {
      opts.signal.addEventListener("abort", () => this.listeners.get(type)?.delete(fn), { once: true });
    }
  }
  dispatch(type, event = {}) {
    const payload = { target: this, preventDefault() {}, ...event };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(payload);
  }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
  focus() { document.activeElement = this; }
}

function countSubtreeListeners(root) {
  let total = 0;
  for (const set of root.listeners.values()) total += set.size;
  for (const child of root.children) total += countSubtreeListeners(child);
  return total;
}

function parseNodeGeometry(nodeGroup) {
  const tr = nodeGroup.getAttribute("transform") || "";
  const m = tr.match(/translate\(\s*([-\d.eE]+)\s+([-\d.eE]+)\s*\)/);
  assert.ok(m, `Missing translate transform on node ${nodeGroup.dataset.nodeId}: ${tr}`);
  const circle = nodeGroup.children.find((el) => el.tagName === "circle");
  assert.ok(circle, "Missing circle inside node group");
  return {
    x: Number(m[1]),
    y: Number(m[2]),
    r: Number(circle.getAttribute("r")),
  };
}

function parsePathCoords(d) {
  const nums = (d.match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/g) || []).map(Number);
  assert.ok(nums.length >= 4 && nums.length % 2 === 0, `Malformed SVG path: ${d}`);
  assert.ok(nums.every(Number.isFinite), `Non-finite coordinates in path: ${d}`);
  const points = [];
  for (let i = 0; i < nums.length; i += 2) points.push({ x: nums[i], y: nums[i + 1] });
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const end = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    command: (d.match(/[A-Za-z]/g) || []).join(""),
    points,
    start: points[0],
    end,
    // For both quadratic (M p0 Q p1 p2) and cubic (M p0 C p1 p2 p3), terminal tangent is proportional to (end - prev).
    endTangent: { x: end.x - prev.x, y: end.y - prev.y },
    spanX: Math.max(...xs) - Math.min(...xs),
    spanY: Math.max(...ys) - Math.min(...ys),
  };
}

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const dot = (u, v) => u.x * v.x + u.y * v.y;

function isForwardArrowPolygon(d) {
  const pts = parsePathCoords(d).points;
  if (pts.length < 3) return false;
  const xs = pts.map((p) => p.x);
  const maxX = Math.max(...xs);
  const minX = Math.min(...xs);
  if (!(maxX > minX)) return false;
  const eps = 1e-6;
  const atMax = pts.filter((p) => Math.abs(p.x - maxX) <= eps);
  const atMin = pts.filter((p) => Math.abs(p.x - minX) <= eps);
  const ySpan = (arr) => Math.max(...arr.map((p) => p.y)) - Math.min(...arr.map((p) => p.y));
  // Forward (+x) arrowhead has a narrow apex at maxX and a wider base at minX.
  return atMax.length === 1 && ySpan(atMin) > ySpan(atMax) && ySpan(atMin) > 0;
}

assert.strictEqual(isForwardArrowPolygon("M 0 1 L 8 4 L 0 7 Z"), true);
assert.strictEqual(isForwardArrowPolygon("M 10 0 L 0 5 L 10 10 Z"), false, "Backward (-x) triangle must fail");

function assertRimAndArrowDirection(label, parsed, targetGeom) {
  const endToTarget = dist(parsed.end, targetGeom);
  assert.ok(
    endToTarget >= targetGeom.r * 0.8 && endToTarget <= targetGeom.r + 12,
    `${label}: end distance ${endToTarget} not clipped to target rim r=${targetGeom.r}`,
  );
  const toTarget = { x: targetGeom.x - parsed.end.x, y: targetGeom.y - parsed.end.y };
  assert.ok(
    dot(parsed.endTangent, toTarget) > 0,
    `${label}: terminal Bezier tangent (${parsed.endTangent.x}, ${parsed.endTangent.y}) must point into target`,
  );
}

const rafQueue = new Map();
let rafSeq = 0;
let cancelledRafs = 0;
let resizeGraph, disconnected = false;
class ResizeObserver {
  constructor(cb) { resizeGraph = cb; }
  observe(el) { assert.strictEqual(el.tagName, "svg"); }
  disconnect() { disconnected = true; }
}
const document = {
  activeElement: null,
  createElementNS(_ns, tag) { return new MockElement(tag); },
};
const window = {
  document,
  AbortController,
  requestAnimationFrame(fn) { const id = ++rafSeq; rafQueue.set(id, fn); return id; },
  cancelAnimationFrame(id) {
    if (rafQueue.delete(id)) cancelledRafs += 1;
  },
};
function flushRaf() {
  const pending = [...rafQueue.entries()];
  rafQueue.clear();
  for (const [, fn] of pending) fn();
}

const source = fs.readFileSync(process.argv[1], "utf8");
vm.runInNewContext(source, { window, document, ResizeObserver, AbortController, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame });

const api = window.ResearchGraph3D;
assert.strictEqual(typeof api.mount, "function");

// 1. Reject incomplete or out-of-range coordinates
const badHost = new MockElement("div");
assert.throws(() => api.mount(badHost, {
  graph: { nodes: [{ id: "a", title: "A" }], edges: [], scene: { positions: { a: [1.5, 0, 0] } } },
  onNode() {}, onEdge() {}, onZoom() {},
}), /三维布局坐标不完整/);

// 2. Mount standalone one-way + mutual pair + self-loop + coincident nodes
const host = new MockElement("div");
const zooms = [];
let nodeClickCount = 0;
let edgeClickCount = 0;
const instance = api.mount(host, {
  graph: {
    nodes: [
      { id: "a", title: "Alpha Paper", kind: "local_document", pagerank: 0.5, rank: 1 },
      { id: "b", title: "Beta Paper", kind: "local_document", pagerank: 0.3, rank: 2 },
      { id: "c", title: "Coincident Paper", kind: "external_metadata", pagerank: -0.2, rank: 3 },
      { id: "d", title: "Delta Paper", kind: "local_document", pagerank: 0.25, rank: 4 },
    ],
    edges: [
      { id: "a->d", source: "a", target: "d" },
      { id: "a->b", source: "a", target: "b" },
      { id: "b->a", source: "b", target: "a" },
      { id: "a->a", source: "a", target: "a" },
      { id: "a->c", source: "a", target: "c" },
    ],
    scene: {
      positions: {
        a: [0, 0, 0],
        b: [0.6, 0.2, -0.3],
        c: [0, 0, 0],
        d: [-0.55, -0.25, 0.25],
      },
    },
  },
  onNode() { nodeClickCount += 1; },
  onEdge() { edgeClickCount += 1; },
  onZoom(v) { zooms.push(v); },
});

const svg = host.children[0];
assert.ok(svg.classList.contains("ex-graph-3d"));
const [defs, floor, edgeLayer, nodeLayer, labelLayer] = svg.children;
assert.ok(defs && floor && edgeLayer && nodeLayer && labelLayer);
assert.strictEqual(labelLayer.getAttribute("class"), "ex-spatial-labels");
assert.strictEqual(labelLayer.children.length, 4);

// Extract actual rendered node centers and radii
const nodeGeom = Object.fromEntries(
  nodeLayer.children.map((g) => [g.dataset.nodeId, parseNodeGeometry(g)])
);
assert.ok(dist(nodeGeom.a, nodeGeom.b) > 40, "Distinct 3D nodes a and b must project apart");
assert.ok(dist(nodeGeom.a, nodeGeom.d) > 40, "Distinct 3D nodes a and d must project apart");
assert.strictEqual(dist(nodeGeom.a, nodeGeom.c), 0, "Coincident nodes a and c should share screen center");

// Verify per-edge markers (orient=auto, forward-pointing arrow geometry) & paths
assert.strictEqual(edgeLayer.children.length, 5);
const edgeById = {};
for (const edgeGroup of edgeLayer.children) {
  const [titleEl, edgeDefs, hit, line] = edgeGroup.children;
  assert.strictEqual(titleEl.tagName, "title");
  const marker = edgeDefs.children[0];
  assert.strictEqual(marker.getAttribute("orient"), "auto", "Arrow marker must orient along terminal tangent");
  assert.ok(Number(marker.getAttribute("refX")) > 0, "Arrow marker refX must be positive");
  const arrow = marker.children[0];
  assert.strictEqual(arrow.getAttribute("class"), "ex-spatial-edge-arrow");
  assert.ok(isForwardArrowPolygon(arrow.getAttribute("d") || ""), "Arrow polygon must taper to a forward +x apex");
  assert.strictEqual(line.getAttribute("marker-end"), `url(#${marker.getAttribute("id")})`);
  const d = line.getAttribute("d");
  assert.strictEqual(hit.getAttribute("d"), d);
  edgeById[edgeGroup.dataset.edgeId] = { d, parsed: parsePathCoords(d) };
}

// 2a. Standalone unidirectional edge a->d
const ad = edgeById["a->d"].parsed;
assert.strictEqual(ad.command, "MQ");
assert.ok(dist(ad.start, ad.end) > 20, "Standalone one-way edge must have non-degenerate span");
assert.ok(Math.abs(dist(ad.start, nodeGeom.a) - nodeGeom.a.r) <= 10, "a->d should start at a's rim");
assertRimAndArrowDirection("a->d", ad, nodeGeom.d);

// 2b. Bidirectional pair a->b and b->a: both clipped at source/target rims, tangent into target, opposite sides of chord
const ab = edgeById["a->b"].parsed;
const ba = edgeById["b->a"].parsed;
assert.strictEqual(ab.command, "MQ");
assert.strictEqual(ba.command, "MQ");
assert.notStrictEqual(edgeById["a->b"].d, edgeById["b->a"].d, "Bidirectional edges must be distinct");
assert.ok(Math.abs(dist(ab.start, nodeGeom.a) - nodeGeom.a.r) <= 10, "a->b should start at a's rim");
assert.ok(Math.abs(dist(ba.start, nodeGeom.b) - nodeGeom.b.r) <= 10, "b->a should start at b's rim");
assertRimAndArrowDirection("a->b", ab, nodeGeom.b);
assertRimAndArrowDirection("b->a", ba, nodeGeom.a);
const crossSide = (ctrl) =>
  (ctrl.x - nodeGeom.a.x) * (nodeGeom.b.y - nodeGeom.a.y) -
  (ctrl.y - nodeGeom.a.y) * (nodeGeom.b.x - nodeGeom.a.x);
assert.ok(
  crossSide(ab.points[1]) * crossSide(ba.points[1]) < 0,
  "Bidirectional control points must lie on opposite sides of chord a-b",
);

// 2c. Self-loop a->a: visible cubic loop, rim-clipped start & end, terminal tangent pointing into node a
const aa = edgeById["a->a"].parsed;
assert.strictEqual(aa.command, "MC");
assert.ok(aa.spanX > 8 && aa.spanY > 8, "Self-loop must have visible 2D span");
assert.ok(Math.abs(dist(aa.start, nodeGeom.a) - nodeGeom.a.r) <= 10, "Self-loop start should sit on a's rim");
assertRimAndArrowDirection("a->a", aa, nodeGeom.a);

// 2d. Coincident nodes a->c: visible cubic curve, rim-clipped end (not collapsed to center), tangent pointing into c
const ac = edgeById["a->c"].parsed;
assert.strictEqual(ac.command, "MC");
assert.ok(Math.max(ac.spanX, ac.spanY) > 8, "Coincident-node edge must remain visibly non-degenerate");
assertRimAndArrowDirection("a->c", ac, nodeGeom.c);

// 3. Selection updates active labels & visibility
instance.setSelection(null, "a->b");
flushRaf();
const activeLabels = labelLayer.children.filter((el) => el.classList.contains("is-active"));
assert.strictEqual(activeLabels.length, 2);
assert.ok(activeLabels.every((el) => el.getAttribute("visibility") === "visible"));

// A selected edge isolates one piece of evidence. Node selection distinguishes
// the two directions without manufacturing a reverse link or mislabelling a loop.
const renderedEdge = id => edgeLayer.children.find(g => g.dataset.edgeId === id);
const opacity = id => Number(renderedEdge(id).children[3].getAttribute("opacity"));
assert.ok(opacity("a->b") > opacity("b->a"));
instance.setSelection("a", null);
flushRaf();
assert.strictEqual(renderedEdge("a->b").dataset.relation, "outgoing");
assert.strictEqual(renderedEdge("b->a").dataset.relation, "incoming");
assert.strictEqual(renderedEdge("a->a").dataset.relation, "self");
instance.setSelection("b", null);
flushRaf();
assert.strictEqual(renderedEdge("a->d").dataset.relation, "");
assert.ok(opacity("a->b") > opacity("a->d"));
const shadows = floor.children.filter(el => el.tagName === "circle");
assert.strictEqual(shadows.length, 4);
const transforms = () => shadows.map(el => el.getAttribute("transform"));
const initialShadows = transforms();
svg.dispatch("keydown", {key: "ArrowRight"});
flushRaf();
assert.notDeepStrictEqual(transforms(), initialShadows);
assert.ok(transforms().every(t => t.startsWith("matrix(") && !/NaN|Infinity/.test(t)));

// 4. Hover toggles .is-hovered cleanly on labelLayer
const nodeC = nodeLayer.children.find((g) => g.dataset.nodeId === "c");
nodeC.dispatch("pointerenter");
flushRaf();
assert.ok(labelLayer.children.some((el) => el.classList.contains("is-hovered") && el.getAttribute("visibility") === "visible"));
nodeC.dispatch("pointerleave");
flushRaf();
assert.strictEqual(labelLayer.children.filter((el) => el.classList.contains("is-hovered")).length, 0);

// 5. Zoom validation & clamping
assert.throws(() => instance.setZoom(NaN), { name: "TypeError", message: /缩放值必须是有限数值/ });
assert.throws(() => instance.setZoom(Infinity), { name: "TypeError", message: /缩放值必须是有限数值/ });
instance.setZoom(10);
assert.strictEqual(zooms.at(-1), 4);
instance.reset();
assert.strictEqual(zooms.at(-1), 1);

// Portrait and landscape use CSS pixels. Sweep both pitch limits and verify
// the same deterministic home projection after rotation, resize and reset.
svg.clientWidth = 356;
svg.clientHeight = 390;
resizeGraph();
flushRaf();
assert.strictEqual(svg.getAttribute("viewBox"), "0 0 356 390");
const centers = () => nodeLayer.children.map(parseNodeGeometry);
const home = centers();
function assertLabelsInFrame() {
  for (const label of labelLayer.children.filter(el => el.getAttribute("visibility") === "visible")) {
    const [,x,y] = label.getAttribute("transform").match(/translate\(([^ ]+) ([^)]+)\)/).map(Number);
    const half = Number(label.children[0].getAttribute("width")) / 2;
    assert.ok(half > 0 && x - half >= 0 && x + half <= 356 && y >= 13 && y <= 377);
  }
}
assertLabelsInFrame();
for (const key of ["ArrowDown", "ArrowUp"]) {
  for (let step = 0; step < 25; step++) {
    svg.dispatch("keydown", { key });
    svg.dispatch("keydown", { key: "ArrowRight" });
    flushRaf();
    assertLabelsInFrame();
    for (const {x, y, r} of centers()) {
      assert.ok(r >= 12 && x >= r && y >= r && x + r <= 356 && y + r <= 390);
    }
  }
}
assert.notDeepStrictEqual(centers(), home);
instance.reset();
flushRaf();
assert.deepStrictEqual(centers(), home);

// A grid seen along the Z axis would hide four of eight papers. Opening fit
// must resolve the silhouette with a real camera rotation, preserving the input.
const corners = Array.from({length: 8}, (_, i) => ({
  id: String(i), title: "论文标题".repeat(80), rank: i + 1, pagerank: .1,
}));
const positions = Object.fromEntries(corners.map(({id}, i) => [id, [1,2,4].map(bit => i & bit ? 1 : -1)]));
const original = JSON.stringify(positions);
const cube = new MockElement("div");
const resizeOriginal = resizeGraph;
const cubeView = api.mount(cube, {graph:{nodes:corners, edges:[], scene:{positions}}, onZoom(){}});
const cubeSvg = cube.children[0];
cubeSvg.clientWidth = 356;
cubeSvg.clientHeight = 390;
resizeGraph();
flushRaf();
const projected = cubeSvg.children[3].children.map(parseNodeGeometry);
for (const a of projected) for (const b of projected) {
  if (a !== b) assert.ok(dist(a,b) > a.r + b.r, "Opening view obscures a corner");
}
assert.ok(cubeSvg.children[4].children[0].children[1].textContent.endsWith("…"));
assert.strictEqual(JSON.stringify(positions), original);
cubeView.destroy();
resizeGraph = resizeOriginal;
disconnected = false;

// 6. Destroy cancels a verified pending RAF, aborts EVERY listener in the SVG subtree, and ignores post-destroy events
const listenersBeforeDestroy = countSubtreeListeners(svg);
assert.ok(listenersBeforeDestroy > 0, "Expected registered event listeners before destroy()");
flushRaf();
assert.strictEqual(rafQueue.size, 0);
instance.setZoom(1.4); // Schedules a pending RAF without flushing
assert.strictEqual(rafQueue.size, 1, "Expected a pending RAF right before destroy()");
const cancelledBefore = cancelledRafs;

instance.destroy();

assert.ok(disconnected);
resizeGraph();
assert.strictEqual(host.children.length, 0, "SVG should be removed from host on destroy()");
assert.strictEqual(rafQueue.size, 0, "Pending RAF queue must be empty after destroy()");
assert.ok(cancelledRafs > cancelledBefore, "destroy() must cancel the queued RAF");
assert.strictEqual(countSubtreeListeners(svg), 0, "AbortController.abort() must clear all SVG subtree listeners");

// Dispatching events on retained SVG/node references after destroy() must invoke zero callbacks and schedule zero RAFs
const zoomCountAfterDestroy = zooms.length;
const nodeClicksBefore = nodeClickCount;
const edgeClicksBefore = edgeClickCount;
nodeC.dispatch("click");
nodeC.dispatch("pointerenter");
svg.dispatch("keydown", { key: "ArrowLeft" });
edgeLayer.children[0].dispatch("click");
instance.setZoom(2);
instance.reset();
assert.strictEqual(zooms.length, zoomCountAfterDestroy);
assert.strictEqual(nodeClickCount, nodeClicksBefore);
assert.strictEqual(edgeClickCount, edgeClicksBefore);
assert.strictEqual(rafQueue.size, 0);

console.log(JSON.stringify({
  ok: true,
  edges: edgeLayer.children.length,
  labels: labelLayer.children.length,
  listenersBeforeDestroy,
  listenersAfterDestroy: countSubtreeListeners(svg),
  cancelledRafs,
}));
"""
    result = subprocess.run([NODE, "-e", harness, str(STATIC / "graph-3d.js")], **SUBPROCESS_KWARGS)
    assert result.returncode == 0, result.stderr or result.stdout
    payload = json.loads(result.stdout.strip())
    assert payload["ok"] is True
    assert payload["edges"] == 5
    assert payload["labels"] == 4
    assert payload["listenersBeforeDestroy"] > 0
    assert payload["listenersAfterDestroy"] == 0
    assert payload["cancelledRafs"] >= 1


@pytest.mark.skipif(not NODE, reason="node executable not available")
def test_research_js_radar_angle_helpers_preserve_precision_and_bounds():
    source = (STATIC / "research.js").read_text(encoding="utf-8")
    # Verify actual control wiring calls both helpers (not dead code)
    assert re.search(r"normalizeYaw\s*\(", source)
    assert re.search(r"clampElevation\s*\(", source)
    apply_fn = _extract_js_balanced_declaration(source, r"function\s+applyRadarView\s*\(")
    assert "normalizeYaw(" in apply_fn and "clampElevation(" in apply_fn

    yaw_decl = _extract_js_balanced_declaration(source, r"const\s+normalizeYaw\s*=")
    elev_decl = _extract_js_balanced_declaration(source, r"const\s+clampElevation\s*=")
    script = (
        yaw_decl
        + "\n"
        + elev_decl
        + """
const assert = require("assert");
// normalizeYaw wraps into (-180, 180] and rounds to 1 decimal place (0.1 deg),
// so -179.999 rounds to -180.0 and maps to 180 on the half-open boundary.
const yawCases = [
  [-179.8, -179.8],
  [-179.999, 180],
  [-180, 180],
  [180, 180],
  [180.2, -179.8],
  [35.4 + 20, 55.4],
  [200, -160],
  [-200, 160],
  [0, 0],
  [-0, 0],
  ["", 35],
  ["   ", 35],
  [null, 35],
  [undefined, 35],
  [NaN, 35],
  [Infinity, 35],
];
for (const [inp, exp] of yawCases) {
  const got = normalizeYaw(inp);
  assert.strictEqual(Object.is(got, -0), false);
  assert.strictEqual(got, exp, `yaw(${inp}) => ${got}, expected ${exp}`);
}
const elevCases = [
  ["", 30],
  ["   ", 30],
  [null, 30],
  [undefined, 30],
  [NaN, 30],
  [Infinity, 30],
  [10, 15],
  [15, 15],
  [30.4, 30.4],
  [75, 75],
  [80, 75],
];
for (const [inp, exp] of elevCases) {
  const got = clampElevation(inp);
  assert.strictEqual(got, exp, `elev(${inp}) => ${got}, expected ${exp}`);
}
console.log("OK");
"""
    )
    result = subprocess.run([NODE, "-e", script], **SUBPROCESS_KWARGS)
    assert result.returncode == 0, result.stderr or result.stdout
    assert result.stdout.strip() == "OK"


def test_research_js_guardrail_overview_safe_dom_and_css_tokens():
    source = (STATIC / "research.js").read_text(encoding="utf-8")
    css = (STATIC / "national-research.css").read_text(encoding="utf-8")
    fn = _extract_js_balanced_declaration(source, r"function\s+renderGuardrailOverview\s*\(")
    assert "innerHTML" not in fn
    assert "rs-guardrail-bar" in fn
    assert "rs-guardrail-stages" in fn
    assert "rs-guardrail-timeline" in fn
    assert "claim_repairs" in fn
    assert "agent_trace" in fn
    assert "renderGuardrailOverview(job, output, sources)" in source
    for token in (".rs-guardrail-bar", ".rs-guardrail-stages", ".rs-guardrail-timeline", ".rs-timeline-item"):
        assert token in css


def test_layout_table_to_data_studio_provenance_wiring():
    layout_js = (STATIC / "layout.js").read_text(encoding="utf-8")
    research_js = (STATIC / "research.js").read_text(encoding="utf-8")
    shell_js = (STATIC / "shell.js").read_text(encoding="utf-8")
    css = (STATIC / "national-research.css").read_text(encoding="utf-8")
    assert "/api/datasets/from-layout-table" in layout_js
    assert "onOpenDataset" in layout_js and "onOpenDataset" in shell_js
    assert "createProvenanceCard" in research_js
    assert "rs-table-provenance" in research_js and ".rs-table-provenance" in css


def test_graph_roles_and_shortest_path_evolution_compare_wiring():
    explore_js = (STATIC / "explore.js").read_text(encoding="utf-8")
    graph_3d_js = (STATIC / "graph-3d.js").read_text(encoding="utf-8")
    shell_js = (STATIC / "shell.js").read_text(encoding="utf-8")
    css = (STATIC / "national-graph.css").read_text(encoding="utf-8")
    assert "findCitationPath" in explore_js
    assert "onCompareEvolution" in explore_js and "onCompareEvolution" in shell_js
    assert "ex-path-panel" in explore_js and ".ex-path-panel" in css
    assert "ex-role-badge" in explore_js and ".ex-role-badge" in css
    assert "nextPathNodes" in graph_3d_js and "nextPathEdges" in graph_3d_js


def test_ux_polish_empty_examples_bibtex_and_ask_selection():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    manage_js = (STATIC / "manage.js").read_text(encoding="utf-8")
    shell_js = (STATIC / "shell.js").read_text(encoding="utf-8")
    assert 'id="emptyExamplesButton"' in html
    assert "emptyExamplesButton" in shell_js
    assert "formatCitation" in manage_js and "bibtex" in manage_js and "gbt7714" in manage_js
    assert "onAskSelection" in manage_js and "onAskSelection" in shell_js




