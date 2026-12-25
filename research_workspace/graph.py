"""Conservative local citation graphs with immutable page/block evidence.

Edges mean A's reference list identifies B. Topic overlap never creates an edge.
Ambiguous identities and missing reference evidence remain unresolved. No network.
"""
from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timezone
import json
from math import ceil, cos, sin, sqrt, tau
from pathlib import Path
import re
import sqlite3
from statistics import median
import unicodedata

import pymupdf

from .discovery import ARXIV_ID
from .library import Library, LibraryError, MUPDF_LOCK

DOI = re.compile(r"10\.\d{4,9}/[-._;()/:A-Z0-9]+", re.I)
ARXIV_REFERENCE = re.compile(r"(?:arxiv\s*:\s*|arxiv\.org/(?:abs|pdf)/)((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*/\d{7})(?:v[1-9]\d*)?)", re.I)
REFERENCE_HEADING = re.compile(r"^\s*(?:\d+[.\s]+)?(?:references|bibliography|参考文献)\s*:?\s*$", re.I)
END_REFERENCES = re.compile(r"^\s*(?:appendix(?:\s+[A-Z0-9])?|appendices|supplementary\s+material|附录)\b", re.I)


def normalized_title(text: str) -> str:
    return " ".join(re.findall(r"[\w]+", unicodedata.normalize("NFKC", text).casefold(), re.UNICODE))


def _doi(text: str) -> set[str]:
    return {match.group().rstrip(".,;").casefold() for match in DOI.finditer(text)}


def _specific_title(title: str) -> bool:
    return len(title) >= 16 and (len(title.split()) >= 3 or len(re.findall(r"[\u3400-\u9fff]", title)) >= 8)


def _contains_title(text: str, title: str) -> bool:
    return f" {title} " in f" {normalized_title(text)} "


def _arxiv_matches(cited: str, own: str) -> bool:
    return cited == own or (not re.search(r"v\d+$", cited) and cited == re.sub(r"v\d+$", "", own))


def _match_block_ids(evidence: list[dict], text: str, method: str, identity: dict) -> list[str]:
    """Locate an already accepted match without modifying its retained evidence."""
    if method == "arxiv_identifier":
        cited = {match[1].casefold() for match in ARXIV_REFERENCE.finditer(text)}
        matched = {value for value in cited if any(_arxiv_matches(value, own) for own in identity["arxiv_ids"])}
        return [item["block_id"] for item in evidence
                if any(match[1].casefold() in matched for match in ARXIV_REFERENCE.finditer(item["text"]))]
    if method == "doi":
        matched = _doi(text) & identity["dois"]
        return [item["block_id"] for item in evidence if matched & _doi(item["text"])]

    # Titles may cross PDF blocks. Map a complete token sequence back to all
    # participating blocks, without using fuzzy similarity or guessing a page.
    tokens, block_ids = [], []
    for item in evidence:
        words = normalized_title(item["text"]).split()
        tokens.extend(words)
        block_ids.extend([item["block_id"]] * len(words))
    for title in sorted(identity["titles"], key=lambda value: (-len(value), value)):
        if not _specific_title(title) or not _contains_title(text, title):
            continue
        words = title.split()
        for start, token in enumerate(tokens):
            if token == words[0] and tokens[start:start + len(words)] == words:
                return list(dict.fromkeys(block_ids[start:start + len(words)]))
    return []


def _title_proof(blocks: list[dict], title: str) -> list[dict]:
    """A PDF title may span adjacent blocks; metadata alone is never proof."""
    if not _specific_title(title):
        return []
    for start in range(len(blocks)):
        group=[]
        for block in blocks[start:start+4]:
            box=json.loads(block['bbox']) if isinstance(block['bbox'],str) else block['bbox']
            if group:
                previous=group[-1]
                prior=json.loads(previous['bbox']) if isinstance(previous['bbox'],str) else previous['bbox']
                if block['page']!=previous['page'] or box[1]-prior[3]>.06:
                    break
            group.append(block)
            combined=' '.join(item['text'] for item in group)
            if len(combined)>1600:
                break
            if _contains_title(combined,title):
                return group
    return []


def _evidence(block: dict, document_id: str, run_id: str) -> dict:
    bbox = block["bbox"]
    return {"document_id": document_id, "run_id": run_id, "page": block["page"],
            "block_id": block["id"], "bbox": json.loads(bbox) if isinstance(bbox, str) else bbox,
            "text": block["text"]}


def _native_front_title(path: Path, blocks: list[dict]) -> tuple[str, list[dict]]:
    """Recover a single prominent title with matching first-page block anchors."""
    try:
        with MUPDF_LOCK, pymupdf.open(path) as pdf:
            page = pdf[0]
            if page.rotation:
                return "", []
            width, height = page.rect.width, page.rect.height
            raw = page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)
    except (OSError, RuntimeError):
        return "", []
    lines = [line for block in raw["blocks"] for line in block.get("lines", ())
             if line["dir"][0] > .99 and line["spans"]]
    sizes = [span["size"] for line in lines for span in line["spans"] if span["text"].strip()]
    if not sizes:
        return "", []
    min_size = median(sizes) * 1.3
    candidates = []
    for line in lines:
        x0, y0, x1, y1 = line["bbox"]
        if y0 >= .35 * height or abs((x0 + x1) / (2 * width) - .5) > .08:
            continue
        text = "".join(span["text"] for span in line["spans"]).strip()
        size = max(span["size"] for span in line["spans"])
        if size >= min_size and any(span["flags"] & 16 for span in line["spans"]) and 4 <= len(text) <= 300:
            candidates.append((y0, y1, size, text, [x0 / width, y0 / height, x1 / width, y1 / height]))
    if not candidates:
        return "", []
    largest = max(item[2] for item in candidates)
    title_lines = sorted(item for item in candidates if item[2] >= .9 * largest)
    if len(title_lines) > 4 or any(
            current[0] - previous[1] > .8 * largest for previous, current in zip(title_lines, title_lines[1:])):
        return "", []
    title = " ".join(item[3] for item in title_lines)
    if len(title) > 300 or not _specific_title(normalized_title(title)):
        return "", []
    anchors = {}
    for _, _, _, text, box in title_lines:
        matching = []
        for block in blocks:
            x0, y0, x1, y1 = json.loads(block["bbox"]) if isinstance(block["bbox"], str) else block["bbox"]
            if (x0 <= box[0] + .002 and y0 <= box[1] + .002
                    and x1 >= box[2] - .002 and y1 >= box[3] - .002
                    and _contains_title(block["text"], normalized_title(text))):
                matching.append(block)
        if len(matching) != 1:
            return "", []
        anchors[matching[0]["id"]] = matching[0]
    return title, list(anchors.values())


def pagerank(node_ids: list[str], edges: list[dict], damping: float = .85) -> dict[str, float]:
    """Unweighted, directed PageRank; dangling mass is redistributed uniformly."""
    if not node_ids:
        return {}
    outgoing = {identifier: set() for identifier in node_ids}
    for edge in edges:
        outgoing[edge["source"]].add(edge["target"])
    count = len(node_ids)
    scores = {identifier: 1 / count for identifier in node_ids}
    for _ in range(100):
        dangling = sum(scores[identifier] for identifier, targets in outgoing.items() if not targets)
        updated = {identifier: (1 - damping) / count + damping * dangling / count for identifier in node_ids}
        for source, targets in outgoing.items():
            for target in targets:
                updated[target] += damping * scores[source] / len(targets)
        if sum(abs(updated[key] - scores[key]) for key in scores) < 1e-10:
            scores = updated
            break
        scores = updated
    return scores


def betweenness_centrality(node_ids: list[str], edges: list[dict]) -> dict[str, float]:
    """Deterministic directed Brandes betweenness centrality normalized to [0, 1]."""
    unique_ids = list(dict.fromkeys(node_ids))
    n = len(unique_ids)
    if n == 0:
        return {}
    betweenness = {identifier: 0.0 for identifier in unique_ids}
    if n <= 2:
        return betweenness
    valid = set(unique_ids)
    adj = {identifier: set() for identifier in unique_ids}
    for edge in edges:
        src, dst = edge.get("source"), edge.get("target")
        if src in valid and dst in valid and src != dst:
            adj[src].add(dst)
    ordered_adj = {identifier: sorted(targets) for identifier, targets in adj.items()}
    for source in sorted(unique_ids):
        stack: list[str] = []
        pred: dict[str, list[str]] = {v: [] for v in unique_ids}
        sigma: dict[str, float] = {v: 0.0 for v in unique_ids}
        dist: dict[str, int] = {v: -1 for v in unique_ids}
        sigma[source] = 1.0
        dist[source] = 0
        queue = deque([source])
        while queue:
            v = queue.popleft()
            stack.append(v)
            for w in ordered_adj[v]:
                if dist[w] < 0:
                    queue.append(w)
                    dist[w] = dist[v] + 1
                if dist[w] == dist[v] + 1:
                    sigma[w] += sigma[v]
                    pred[w].append(v)
        delta = {v: 0.0 for v in unique_ids}
        while stack:
            w = stack.pop()
            if sigma[w] > 0:
                coeff = (1.0 + delta[w]) / sigma[w]
                for v in pred[w]:
                    delta[v] += sigma[v] * coeff
            if w != source:
                betweenness[w] += delta[w]
    scale = 1.0 / ((n - 1) * (n - 2))
    return {identifier: round(betweenness[identifier] * scale, 8) for identifier in unique_ids}


def classify_structural_role(in_degree: int, out_degree: int, betweenness: float) -> tuple[str, str, str]:
    """Classify a node's deterministic structural role strictly from local graph topology."""
    if in_degree == 0 and out_degree == 0:
        return ("isolated", "独立节点", "当前局域集合内尚无已确认的引用或被引连线。")
    if in_degree > 0 and out_degree > 0:
        if betweenness > 0:
            return ("bridge", "桥接枢纽", "同时承接前置文献并被后续工作引用，位于局域知识传递的最短路径上。")
        return ("bridge", "桥接枢纽", "在当前集合内同时具备引用与被引关系，连接上下游研究脉络。")
    if in_degree > 0:
        return ("foundational", "局域基石", "被当前集合内其他文献引用且无局域出边，构成该集合的基础参考节点。")
    if out_degree >= 2:
        return ("survey_frontier", "综合/前沿节点", "引用了集合内多篇文献且暂无局域被引，倾向于方法综合或较新进展。")
    return ("frontier", "前沿引用节点", "引用了集合内已有文献，尚未在当前集合内被后续文献引用。")


def shortest_citation_path(node_ids: list[str], edges: list[dict], source: str, target: str) -> dict | None:
    """Find a deterministic shortest verified citation path between two nodes.

    Prefers directed source -> target, then directed target -> source, and
    finally shortest undirected chain with explicit hop directions.
    """
    valid = set(node_ids)
    if source not in valid or target not in valid or source == target:
        return None
    directed = defaultdict(list)
    undirected = defaultdict(list)
    for edge in edges:
        src, dst = edge.get("source"), edge.get("target")
        if src not in valid or dst not in valid or src == dst:
            continue
        directed[src].append((dst, edge, "forward"))
        undirected[src].append((dst, edge, "forward"))
        undirected[dst].append((src, edge, "reverse"))
    for mapping in (directed, undirected):
        for key in mapping:
            mapping[key].sort(key=lambda item: (item[0], item[1].get("id", "")))

    def bfs(adj, start, goal):
        queue = deque([start])
        parent: dict[str, tuple[str, dict, str] | None] = {start: None}
        while queue:
            cur = queue.popleft()
            if cur == goal:
                hops = []
                nodes_seq = [cur]
                step = parent[cur]
                while step is not None:
                    prev, edge, direction = step
                    hops.append({"edge_id": edge.get("id", f"{edge['source']}->{edge['target']}"),
                                 "source": edge["source"], "target": edge["target"], "direction": direction})
                    nodes_seq.append(prev)
                    step = parent[prev]
                hops.reverse()
                nodes_seq.reverse()
                return nodes_seq, hops
            for nxt, edge, direction in adj.get(cur, ()):
                if nxt not in parent:
                    parent[nxt] = (cur, edge, direction)
                    queue.append(nxt)
        return None

    for mode_name, adj, start, goal in (
        ("directed_forward", directed, source, target),
        ("directed_reverse", directed, target, source),
        ("undirected", undirected, source, target),
    ):
        found = bfs(adj, start, goal)
        if found is not None:
            nodes_seq, hops = found
            return {"mode": mode_name, "nodes": nodes_seq, "edges": hops, "length": len(hops)}
    return None


def citation_scene(nodes: list[dict], edges: list[dict]) -> dict:
    """Lay out verified citation components, retaining their original node IDs."""
    neighbors = {node["id"]: set() for node in nodes}
    for edge in edges:
        source, target = edge.get("source"), edge.get("target")
        if source not in neighbors or target not in neighbors:
            continue
        if source == target:
            continue
        neighbors[source].add(target)
        neighbors[target].add(source)

    # Traverse each weakly connected component from its most connected paper.
    # Sorting its layers makes their coordinates independent of discovery order.
    components: list[list[list[str]]] = []
    seen: set[str] = set()
    for root in sorted(neighbors, key=lambda node_id: (-len(neighbors[node_id]), node_id)):
        if root in seen:
            continue
        layers: list[list[str]] = []
        pending = deque([(root, 0)])
        seen.add(root)
        while pending:
            node_id, depth = pending.popleft()
            if depth == len(layers):
                layers.append([])
            layers[depth].append(node_id)
            new_neighbors = neighbors[node_id] - seen
            seen.update(new_neighbors)
            pending.extend((neighbor, depth + 1) for neighbor in sorted(new_neighbors))
        components.append(layers)

    points: dict[str, tuple[float, float, float]] = {}
    grid_width = ceil(len(components) ** (1 / 3))
    golden_turn = (3 - sqrt(5)) / 2
    for index, layers in enumerate(components):
        center_x = 2.4 * (index % grid_width)
        center_y = 2.4 * (index // grid_width % grid_width)
        center_z = 2.4 * (index // (grid_width * grid_width))
        max_depth = len(layers) - 1
        for depth, layer in enumerate(layers):
            z = center_z + (1.5 * depth / max_depth - .75 if max_depth else 0)
            for slot, node_id in enumerate(sorted(layer)):
                angle = tau * (slot / len(layer) + depth * golden_turn)
                radius = .72 if depth else 0
                points[node_id] = (center_x + radius * cos(angle), center_y + radius * sin(angle), z)

    positions = {}
    if points:
        axes = tuple(zip(*points.values()))
        centers = tuple((min(axis) + max(axis)) / 2 for axis in axes)
        scale = max(max(axis) - min(axis) for axis in axes) / 2 or 1
        positions = {
            node_id: [round((value - center) / scale, 6) for value, center in zip(point, centers)]
            for node_id, point in points.items()
        }
    return {
        "positions": positions,
        "method": {
            "name": "citation-components",
            "explanation": "同一引用连通组在空间中聚集，组内按距连接最多文献的最少引用跳数分层。请结合有向连线与原文依据核对关系。",
        },
    }


class GraphService:
    def __init__(self, library: Library):
        self.library = library

    def _catalog(self) -> tuple[list[dict], dict[str, str]]:
        path = self.library.data_dir / "discovery.sqlite3"
        if not path.exists():
            return [], {}
        # Discovery owns this schema. This read-only connection never creates it.
        with sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=30) as db:
            records = [json.loads(row[0]) for row in db.execute("SELECT record FROM papers")]
            imported = dict(db.execute("SELECT paper_id,document_id FROM imports"))
        return records, imported

    def _blocks(self, document: dict, run_id: str) -> list[dict]:
        with self.library._connection() as db:
            return [dict(row) for row in db.execute(
                "SELECT id,page,ordinal,text,bbox FROM blocks WHERE run_id=? ORDER BY page,ordinal", (run_id,))]

    def _references(self, document: dict, run_id: str, blocks: list[dict]) -> tuple[list[dict], str]:
        getter = getattr(self.library, "get_structure", None)
        if callable(getter):
            structure = getter(document["id"], run_id=run_id)
            return list(structure.get("references", [])), structure.get("method", "structure")
        # Incremental fallback for the original parser. Require an explicit
        # References heading and retain each source block's page and identity.
        references = []
        inside = False
        for block in blocks:
            selected = []
            for line in block["text"].splitlines():
                if REFERENCE_HEADING.match(line):
                    inside = True
                    continue
                if inside and END_REFERENCES.match(line):
                    inside = False
                elif inside:
                    selected.append(line)
            text = "\n".join(selected).strip()
            if text:
                references.append({"id": f"ref:{block['id']}", "text": text,
                                   "evidence": [_evidence(block, document["id"], run_id)], "citation_ids": []})
        return references, "explicit_reference_heading_blocks"

    @staticmethod
    def _validated_reference(reference: dict, document: dict, run_id: str,
                             blocks_by_id: dict[str, dict]) -> tuple[str, list[dict]] | None:
        raw = reference.get("evidence", [])
        if isinstance(raw, dict):
            raw = [raw]
        raw = [*raw, *reference.get('continuation_evidence', [])]
        evidence = []
        retained_blocks = set()
        for item in raw:
            if item.get("document_id", document["id"]) != document["id"] or item.get("run_id", run_id) != run_id:
                return None
            block = blocks_by_id.get(item.get("block_id"))
            if not block or item.get("page", block["page"]) != block["page"]:
                return None
            if block['id'] not in retained_blocks:
                evidence.append(_evidence(block, document["id"], run_id))
                retained_blocks.add(block['id'])
        text = str(reference.get("text", ""))
        if not text or not evidence:
            return None
        # Do not trust a generated reference title unless it is actually present
        # in the retained parser evidence. Normalize whitespace/punctuation only.
        if normalized_title(text) not in normalized_title(" ".join(item["text"] for item in evidence)):
            return None
        return text, evidence

    def build(self, document_ids: list[str] | None = None, *,
              run_ids: dict[str, str | None] | None = None) -> dict:
        if document_ids is not None and (not isinstance(document_ids, list) or not all(isinstance(item, str) for item in document_ids)):
            raise LibraryError("图谱文献列表格式不正确。")
        documents = ([doc for doc in self.library.list_documents() if doc.get("is_current_version", True) and not doc.get("archived_at")]
                     if document_ids is None else [self.library.get_document(identifier) for identifier in dict.fromkeys(document_ids)])
        if len(documents) > 100:
            raise LibraryError("一次最多构建100篇本地文献的局域引用图谱。")
        if run_ids is not None:
            if (document_ids is None or not isinstance(run_ids, dict)
                    or set(run_ids) != {doc['id'] for doc in documents}
                    or any(value is not None and not isinstance(value, str) for value in run_ids.values())):
                raise LibraryError("固定图谱解析版本必须与明确选择的文献一一对应。")
            frozen = []
            for doc in documents:
                run = self.library.get_run(run_ids[doc['id']]) if run_ids[doc['id']] else None
                if run and (run['document_id'] != doc['id'] or run['status'] not in {'completed', 'partial'}):
                    raise LibraryError("图谱解析版本不属于选定文献或尚未完成。")
                frozen.append({**doc, 'available_run': run})
            documents = frozen
        catalog, imported = self._catalog()
        metadata_by_document = defaultdict(list)
        for record in catalog:
            if record["id"] in imported:
                metadata_by_document[imported[record["id"]]].append(record)
        nodes = {}
        identities = {}
        document_blocks = {}
        reference_sets = {}
        unresolved = []
        extraction_methods = set()
        for doc in documents:
            run = doc.get("available_run")
            blocks = self._blocks(doc, run["id"]) if run else []
            document_blocks[doc["id"]] = blocks
            first_page = [block for block in blocks if block["page"] == 1]
            title = normalized_title(doc["title"])
            title_proof = _title_proof(first_page,title)
            node_evidence = [_evidence(block, doc["id"], run["id"]) for block in title_proof]
            identity = {"titles": {title} if title_proof else set(), "arxiv_ids": set(), "dois": set()}
            for block in first_page:
                content = block["text"].strip()
                own_arxiv = re.match(r"^arxiv\s*:\s*(" + ARXIV_ID.pattern + r")", content, re.I)
                own_doi = _doi(content) if len(content.split()) <= 3 and re.match(r"^(?:doi\s*:|https?://(?:dx\.)?doi\.org/|10\.)", content, re.I) else set()
                if own_arxiv:
                    identity["arxiv_ids"].add(own_arxiv[1].casefold())
                if own_doi:
                    identity["dois"].update(own_doi)
                if own_arxiv or own_doi:
                    node_evidence.append(_evidence(block, doc["id"], run["id"]))
            metadata_sources = []
            display_title = doc["title"]
            filename_stem = Path(doc["filename"]).stem
            if (not title_proof and display_title == filename_stem
                    and filename_stem.casefold() in identity["arxiv_ids"]):
                # The PDF itself must confirm the filename's arXiv marker before
                # layout can supply a title for an otherwise unnamed import.
                native_title, anchors = _native_front_title(self.library._source_path(doc["id"]), first_page)
                if anchors:
                    display_title = native_title
                    identity["titles"].add(normalized_title(native_title))
                    node_evidence.extend(_evidence(block, doc["id"], run["id"]) for block in anchors)
            for record in metadata_by_document[doc["id"]]:
                if not record.get("metadata_verified"):
                    continue
                identity["arxiv_ids"].add(record["arxiv_id"].casefold())
                if record.get("doi"):
                    identity["dois"].update(_doi(record["doi"]))
                identity["titles"].add(normalized_title(record["title"]))
                metadata_sources.append({"source_url": record["source_url"], "retrieved_at": record["retrieved_at"], "paper_id": record["id"]})
            nodes[doc["id"]] = {"id": doc["id"], "document_id": doc["id"], "run_id": run["id"] if run else None,
                                "title": display_title, "filename": doc["filename"], "kind": "local_document",
                                "fulltext_available": bool(run), "evidence": node_evidence, "metadata_sources": metadata_sources}
            identities[doc["id"]] = identity
            if run:
                references, method = self._references(doc, run["id"], blocks)
                reference_sets[doc["id"]] = references
                extraction_methods.add(str(method))
                if not references:
                    unresolved.append({"document_id": doc["id"], "reason": "未识别到可核验的参考文献区，未根据主题相似度建立引用边。", "evidence": []})
            else:
                unresolved.append({"document_id": doc["id"], "reason": "暂无可用文字解析结果。", "evidence": []})

        local_arxiv_ids = set().union(*(item["arxiv_ids"] for item in identities.values())) if identities else set()
        external = {}
        for paper in catalog:
            if not paper.get("metadata_verified") or paper["arxiv_id"].casefold() in local_arxiv_ids:
                continue
            external[paper["id"]] = {"id": paper["id"], "document_id": None, "run_id": None, "title": paper["title"],
                                     "kind": "external_metadata", "fulltext_available": False, "evidence": [],
                                     "source_url": paper["source_url"], "retrieved_at": paper["retrieved_at"],
                                     "metadata_sources": [{"paper_id": paper["id"], "source_url": paper["source_url"], "retrieved_at": paper["retrieved_at"]}]}
            identities[paper["id"]] = {"arxiv_ids": {paper["arxiv_id"].casefold()}, "dois": _doi(paper.get("doi") or ""),
                                       "titles": {normalized_title(paper["title"])}}

        edge_map = {}
        matched_reference_count = 0
        for doc in documents:
            source = doc["id"]
            run = doc.get("available_run")
            if not run:
                continue
            by_id = {block["id"]: block for block in document_blocks[source]}
            for reference in reference_sets.get(source, []):
                validated = self._validated_reference(reference, doc, run["id"], by_id)
                if not validated:
                    unresolved.append({"document_id": source, "reference_id": reference.get("id"), "reason": "参考书目无法与保留的原文块一致核对，未连边。", "evidence": []})
                    continue
                text, evidence = validated
                cited_arxiv = {match[1].casefold() for match in ARXIV_REFERENCE.finditer(text)}
                cited_doi = _doi(text)
                matches = {}
                for target, identity in identities.items():
                    if target == source:
                        continue
                    arxiv_match = any(_arxiv_matches(cited, own) for cited in cited_arxiv for own in identity["arxiv_ids"])
                    doi_match = bool(cited_doi & identity["dois"])
                    title_match = any(_specific_title(title) and _contains_title(text, title) for title in identity["titles"])
                    # A title must not override a contradictory known identifier.
                    if (cited_arxiv and identity["arxiv_ids"] and not arxiv_match) or (cited_doi and identity["dois"] and not doi_match):
                        title_match = False
                    if arxiv_match or doi_match or title_match:
                        matches[target] = "arxiv_identifier" if arxiv_match else ("doi" if doi_match else "exact_title_in_reference")
                # A parsed block can hold multiple distinct references. Multiple
                # targets are acceptable only if they identify different works;
                # a shared identifier/title across versions remains ambiguous.
                accepted = {}
                for target, method in matches.items():
                    identity = identities[target]
                    collisions = []
                    for other in matches:
                        if other == target:
                            continue
                        theirs = identities[other]
                        if method == "arxiv_identifier":
                            same = any(own == another or (re.sub(r"v\d+$", "", own) in cited_arxiv and re.sub(r"v\d+$", "", own) == re.sub(r"v\d+$", "", another)) for own in identity["arxiv_ids"] for another in theirs["arxiv_ids"])
                        elif method == "doi":
                            same = bool(identity["dois"] & theirs["dois"])
                        else:
                            same = bool(identity["titles"] & theirs["titles"])
                        if same:
                            collisions.append(other)
                    if not collisions:
                        accepted[target] = method
                    else:
                        unresolved.append({"document_id": source, "reference_id": reference.get("id"), "reason": "引用目标存在多个同名或版本候选，无法唯一确认。", "candidate_ids": [target, *collisions], "evidence": evidence})
                if not matches:
                    unresolved.append({"document_id": source, "reference_id": reference.get("id"), "reference_text": text,
                                       "reason": "尚未在本地文献及已核验公开元数据中找到明确引用目标。", "evidence": evidence})
                for target, method in accepted.items():
                    if target in external:
                        nodes[target] = external[target]
                    key = (source, target)
                    if key not in edge_map:
                        edge_map[key] = {"id": f"{source}->{target}", "source": source, "target": target, "type": "citation",
                                         "match_method": method, "evidence": [], "reference_ids": [], "citation_ids": [],
                                         "match_block_ids": _match_block_ids(evidence, text, method, identities[target])}
                    edge = edge_map[key]
                    retained = {(item["run_id"], item["block_id"]) for item in edge["evidence"]}
                    edge["evidence"].extend(item for item in evidence if (item["run_id"], item["block_id"]) not in retained)
                    if reference.get("id") not in edge["reference_ids"]:
                        edge["reference_ids"].append(reference.get("id"))
                    edge["citation_ids"] = sorted(set(edge["citation_ids"] + reference.get("citation_ids", [])))
                    matched_reference_count += 1

        edges = list(edge_map.values())
        scores = pagerank(list(nodes), edges)
        betw = betweenness_centrality(list(nodes), edges)
        incoming = defaultdict(int)
        outgoing = defaultdict(int)
        for edge in edges:
            incoming[edge["target"]] += 1
            outgoing[edge["source"]] += 1
        ordered = sorted(nodes, key=lambda identifier: (-scores[identifier], identifier))
        role_summary = {"foundational": 0, "bridge": 0, "survey_frontier": 0, "frontier": 0, "isolated": 0}
        for index, identifier in enumerate(ordered):
            node = nodes[identifier]
            s_role, s_label, s_reason = classify_structural_role(incoming[identifier], outgoing[identifier], betw[identifier])
            role_summary[s_role] = role_summary.get(s_role, 0) + 1
            node.update(in_degree=incoming[identifier], out_degree=outgoing[identifier], pagerank=round(scores[identifier], 8),
                        centrality=round(scores[identifier], 8), betweenness=betw[identifier], rank=index + 1,
                        role="isolated" if incoming[identifier] + outgoing[identifier] == 0 else ("locally_cited" if incoming[identifier] else "citing_document"),
                        structural_role=s_role, structural_role_label=s_label, structural_role_reason=s_reason)
        return {"nodes": [nodes[identifier] for identifier in ordered], "edges": edges,
                "role_summary": role_summary,
                "unresolved": unresolved[:500], "unresolved_count": len(unresolved),
                "matched_reference_count": matched_reference_count, "generated_at": datetime.now(timezone.utc).isoformat(),
                "method": {"name": "PageRank + Brandes Betweenness", "damping": .85, "direction": "A → B 表示 A 的参考书目引用 B。",
                           "scope": "当前选定文献与其中可匹配的已核验外部书目", "reference_extraction": sorted(extraction_methods),
                           "explanation": "分数沿引用方向传播并均匀分配无出边节点权重，同时结合出入度与 Brandes 介数中心性划分局域结构角色。所有指标仅反映当前局域样本，不能据此认定学界整体地位。"},
                "network_used": False,
                "limitations": ["未能提取参考文献、缺少标识或存在版本歧义的关系保持未确认，不按主题相似度补边。",
                                "元数据节点未下载全文，不能视为可全文问答的文献。", "这里不自动判断某条引用的学术价值或是否属于应付式引用。"]}
