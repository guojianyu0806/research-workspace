"""Conservative candidates for native numeric tables separated by horizontal rules.

All input coordinates are unrotated. Never infer missing scores or split compound
values. Retain the original header tokens and word boxes for visual review.
"""
from collections import defaultdict
from statistics import median
import re

_NUMBER = re.compile(r"(?:[-−–—]|[+-]?\d+(?:\.\d+)?[%*]?)(?:/(?:[-–]|\d+(?:\.\d+)?))?")


def _x(w):
    return (w[0] + w[2]) / 2


def _y(w):
    return (w[1] + w[3]) / 2


def _lines(words):
    groups = []
    for word in sorted(words, key=_y):
        if not groups or _y(word) - _y(groups[-1][0]) > 2.3:
            groups.append([])
        groups[-1].append(word)
    return [sorted(line, key=_x) for line in groups]


def _text(words):
    return " ".join(w[4] for w in words)


def _box(words):
    return (min(w[0] for w in words), min(w[1] for w in words),
            max(w[2] for w in words), max(w[3] for w in words))


def _decode(rules, words):
    head = _lines([w for w in words if _y(w) < rules[1]])
    body = [w for w in words if _y(w) > rules[1]]
    if not head or len(head) > 4 or not body:
        return
    # Find the header line best supported by repeated numeric column centres.
    numeric = [w for w in body if _NUMBER.fullmatch(w[4])]
    if not 6 <= len(numeric) <= 1600:
        return
    def supported(w):
        return sum(abs(_x(n)-_x(w)) <= 4 for n in numeric) >= 2

    if sum(map(len, head)) > 128:
        return
    possible = [[w for w in line if supported(w)] for line in head]
    columns = max(possible, key=len)
    if len(columns) < 3 or len(columns) > 32:
        return
    xs = list(map(_x, columns))
    if min(b-a for a,b in zip(xs, xs[1:])) < 10:
        return
    edge = min(columns[0][0], xs[0] - (xs[1]-xs[0]) * .48)
    labels = [w for line in head for w in line if _x(w) < edge]
    if not 1 <= len(labels) <= 2:
        return
    # Repeated leaf labels need equally sized parent groups, never silently
    # collapse two columns with the same name (e.g. two evaluation cutoffs).
    headers = [[w] for w in columns]
    leaf = [w[4] for w in columns]
    if len(set(leaf)) < len(leaf):
        parents = [w for line in head for w in line if _x(w) >= edge and _y(w) < _y(columns[0])-3]
        if len(parents) < 2 or len(columns) % len(parents):
            return
        size = len(columns) // len(parents)
        if leaf != leaf[:size] * len(parents):
            return
        for j, parent in enumerate(parents):
            if abs(_x(parent)-median(xs[j*size:(j+1)*size])) > 10:
                return
            for group in headers[j*size:(j+1)*size]:
                group.insert(0, parent)
    if len(set(map(_text, headers))) != len(headers):
        return

    # Respect group labels centred vertically across several rows.
    rows = [[labels] + headers]
    for top, bottom in zip(rules[1:],rules[2:]):
        band = [w for w in body if top < _y(w) < bottom]
        group = []
        if len(labels) == 2:
            group = [w for w in band if _x(w) < labels[1][0]-2]
            band = [w for w in band if w not in group]
        else:
            # A side legend outside the model column is not a model name.
            band = [w for w in band if w[2] > labels[0][0]-2]
        lines = _lines(band)
        grouped = len(group) == 1
        if len(group) > 1 and len(group) != len(lines):
            return
        for line in lines:
            prefix = group if grouped else [w for w in group if abs(_y(w)-_y(line[0])) <= 2.3]
            if group and not prefix:
                return
            name = [w for w in line if _x(w) < edge]
            if not name or not any(any(c.isalpha() for c in w[4]) for w in name):
                return
            values = [[] for _ in headers]
            for w in line[len(name):]:
                k = min(range(len(xs)), key=lambda i: abs(xs[i]-_x(w)))
                values[k].append(w)
            for k, tokens in enumerate(values):
                if not _NUMBER.fullmatch(_text(tokens).replace(" ", "")):
                    return
                x0, _, x1, _ = _box(tokens)
                if abs((x0+x1)/2-xs[k]) > 5:
                    return
            rows.append([prefix + name] + values)
    if len(rows) >= 3:
        return rows


def candidates(page):
    rules = defaultdict(set)
    for path in page.get_drawings():
        rect = path["rect"]
        if rect.width >= 90 and rect.height < 1.5:
            rules[round(rect.x0), round(rect.x1)].add(round((rect.y0+rect.y1)/2, 1))
    groups = [(a,b,sorted(ys)) for (a,b),ys in rules.items() if 3 <= len(ys) <= 60]
    if not groups or len(groups) > 24:
        return
    words = page.get_text("words")
    if len(words) > 6000:
        return
    for left, right, lines in sorted(groups):
        if lines[-1]-lines[0] < 22 or min(b-a for a,b in zip(lines,lines[1:])) < 4:
            continue
        region = [w for w in words if left <= _x(w) <= right and lines[0] < _y(w) < lines[-1]]
        rows = _decode(lines, region)
        if not rows:
            continue
        header = [_text(line) for line in _lines([w for w in region if _y(w) < lines[1]])]
        yield (left,lines[0],right,lines[-1]), header, [
            [(_text(cell), _box(cell), [w[:4] for w in cell]) for cell in row] for row in rows]
