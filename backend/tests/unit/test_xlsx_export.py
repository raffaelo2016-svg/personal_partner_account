"""Тесты генератора XLSX: структура контейнера, экранирование, числа."""

from __future__ import annotations

import io
import zipfile
from xml.etree import ElementTree

from app.services.xlsx_export import Sheet, build_xlsx

MAIN_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def _parts(payload: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def test_container_has_required_parts() -> None:
    payload = build_xlsx([Sheet(name="Клиенты", columns=[("ФИО", 30)], rows=[["Иванов"]])])
    parts = _parts(payload)

    assert "[Content_Types].xml" in parts
    assert "_rels/.rels" in parts
    assert "xl/workbook.xml" in parts
    assert "xl/_rels/workbook.xml.rels" in parts
    assert "xl/styles.xml" in parts
    assert "xl/worksheets/sheet1.xml" in parts

    # Все части — валидный XML.
    for name, content in parts.items():
        if name.endswith(".xml") or name.endswith(".rels"):
            ElementTree.fromstring(content)


def test_sheet_names_and_values() -> None:
    payload = build_xlsx(
        [
            Sheet(name="Клиенты", columns=[("ФИО", 30), ("Дней", 8)], rows=[["Петров", 148]]),
            Sheet(name="Сводка", columns=[("Показатель", 40)], rows=[["Всего"]]),
        ]
    )
    parts = _parts(payload)

    workbook = ElementTree.fromstring(parts["xl/workbook.xml"])
    names = [sheet.get("name") for sheet in workbook.iter(f"{MAIN_NS}sheet")]
    assert names == ["Клиенты", "Сводка"]

    sheet = ElementTree.fromstring(parts["xl/worksheets/sheet1.xml"])
    values = [node.text for node in sheet.iter(f"{MAIN_NS}t")]
    assert values == ["ФИО", "Дней", "Петров"]

    # Число записано числом, а не строкой.
    numeric = [
        cell
        for cell in sheet.iter(f"{MAIN_NS}c")
        if cell.get("r") == "B2"
    ]
    assert numeric and numeric[0].get("t") is None


def test_escaping_and_illegal_characters() -> None:
    payload = build_xlsx(
        [Sheet(name="Тест", columns=[("Поле", 20)], rows=[["ООО «Ромашка» & <партнёр>\x00"]])]
    )
    xml = _parts(payload)["xl/worksheets/sheet1.xml"].decode("utf-8")

    assert "&amp;" in xml
    assert "&lt;" in xml
    assert "\x00" not in xml


def test_header_is_bold_and_frozen() -> None:
    payload = build_xlsx([Sheet(name="Тест", columns=[("Поле", 20)], rows=[["значение"]])])
    parts = _parts(payload)

    styles = parts["xl/styles.xml"].decode("utf-8")
    assert "<b/>" in styles

    sheet = parts["xl/worksheets/sheet1.xml"].decode("utf-8")
    assert 'state="frozen"' in sheet


def test_empty_sheet_is_valid() -> None:
    payload = build_xlsx([])
    parts = _parts(payload)
    assert "xl/worksheets/sheet1.xml" in parts
    ElementTree.fromstring(parts["xl/worksheets/sheet1.xml"])
