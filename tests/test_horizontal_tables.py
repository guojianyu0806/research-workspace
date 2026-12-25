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


def test_import_layout_table_to_dataset_and_chart_preserves_provenance(tmp_path):
    from fastapi.testclient import TestClient
    from research_workspace.api import create_app
    from research_workspace.visualization import DataStudio, render_chart

    app = create_app(tmp_path, start_worker=False)
    with pymupdf.open() as doc:
        page = doc.new_page(width=420, height=350)
        for y in (60, 90, 120, 150, 180):
            page.draw_line((40, y), (360, y))
        for r, row in enumerate([
            ("Model", "Dev", "Test", "Cost"),
            ("Alpha", "5.2", "6.1", "3.4"),
            ("Beta", "4.2", "2.3", "3.1"),
            ("Gamma", "6.8", "7.4", "2.9"),
        ]):
            for c, word in enumerate(row):
                x = 80 + 80 * c - pymupdf.get_text_length(word, fontsize=10) / 2
                page.insert_text((x, 80 + 30 * r), word, fontsize=10)
        pdf_bytes = doc.tobytes()

    with TestClient(app, base_url="http://127.0.0.1:8765") as client:
        up = client.post("/api/documents", files={"file": ("benchmark.pdf", pdf_bytes, "application/pdf")})
        assert up.status_code == 202, up.text
        doc_id = up.json()["document"]["id"]
        Library(tmp_path).process_next_job()

        layout = client.get(f"/api/documents/{doc_id}/layout/pages/1").json()
        table = next(t for t in layout["tables"] if t["method"] == "native_horizontal_rules")

        imported = client.post("/api/datasets/from-layout-table", json={
            "document_id": doc_id,
            "run_id": layout["run_id"],
            "page": 1,
            "table_id": table["id"],
        })
        assert imported.status_code == 201, imported.text
        payload = imported.json()
        dataset = payload["dataset"]
        suggested = payload["suggested_chart"]
        assert dataset["row_count"] == 3
        assert dataset["headers"] == ["Model", "Dev", "Test", "Cost"]
        assert dataset["source_evidence"]["document_id"] == doc_id
        assert dataset["source_evidence"]["run_id"] == layout["run_id"]
        assert dataset["source_evidence"]["page"] == 1
        assert dataset["source_evidence"]["table_id"] == table["id"]
        assert dataset["source_evidence"]["bbox"] == pytest.approx(table["bbox"])
        assert suggested["x"] == "Model"
        assert suggested["y"] == ["Dev", "Test", "Cost"]

        chart_resp = client.post(f"/api/datasets/{dataset['id']}/charts", json=suggested)
        assert chart_resp.status_code == 200, chart_resp.text
        chart = chart_resp.json()["chart"]
        assert chart["source_evidence"]["document_id"] == doc_id
        assert chart["source_evidence"]["page"] == 1
        assert "<svg" in render_chart(chart["spec"])

        # Missing table ID returns 400 cleanly.
        missing = client.post("/api/datasets/from-layout-table", json={
            "document_id": doc_id, "page": 1, "table_id": "table-999",
        })
        assert missing.status_code == 400

