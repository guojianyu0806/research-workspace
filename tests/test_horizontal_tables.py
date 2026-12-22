"""Small non-paper controls for spatial extraction and conservative rejection."""
import pymupdf
import pytest

from research_workspace.library import Library
from research_workspace.layout import LayoutService


def observe(tmp_path, rotation=0, missing=False, grid=False, repeated=False):
    library = Library(tmp_path)
    with pymupdf.open() as doc:
        page = doc.new_page(width=420, height=350)
        for y in (60, 90, 120, 150):
            page.draw_line((40, y), (360, y))
        if grid:
            for x in (40, 120, 200, 280, 360):
                page.draw_line((x, 60), (x, 150))
        for r, row in enumerate([("Name", "Dev", "Dev" if repeated else "Test", "Cost"),
                                 ("Alpha", "5.2", "6.1", "3.4"), ("Beta", "4.2", "2.3", "3.1")]):
            for c, word in enumerate(row):
                if missing and (r,c) == (2,2):
                    continue
                x = 80+80*c-pymupdf.get_text_length(word, fontsize=10)/2
                page.insert_text((x,80+30*r),word,fontsize=10)
        page.set_rotation(rotation)
        data = doc.tobytes()
    item = library.import_document(data, "control.pdf")["document"]
    library.process_next_job()
    return LayoutService(library).analyze_page(item["id"],1)


@pytest.mark.parametrize("rotation", [0,90,180,270])
def test_word_anchor_follows_rotation(tmp_path, rotation):
    view = observe(tmp_path,rotation)
    table, = view["tables"]
    assert table["needs_review"] and table["method"] == "native_horizontal_rules"
    assert table["header_lines"] == ["Name Dev Test Cost"]
    cell = next(c for c in table["cells"] if c["row"] == 2 and c["column"] == 1)
    assert cell["text"] == "4.2" and cell["evidence"]["run_id"] == view["run_id"]
    target = next(line for line in view["text_regions"] if line["text"] == "4.2")
    assert cell["bbox"] == pytest.approx(target["bbox"])


@pytest.mark.parametrize("option", ["missing","repeated","grid"])
def test_no_invented_value_or_duplicate(tmp_path, option):
    view = observe(tmp_path, **{option:True})
    assert all(t["method"] != "native_horizontal_rules" for t in view["tables"])
    if option == "grid":
        assert len(view["tables"]) == 1
