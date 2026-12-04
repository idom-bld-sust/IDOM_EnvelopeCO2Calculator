"""Verify all current Lists columns. Set MATERIALS_WORKBOOK to the source XLSM path."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote

import openpyxl

from extract_from_xlsx import MATERIAL_OVERRIDES, PRESSURE_PLATE_IDS, extract_materials, material_columns, parse_conversion_numbers, purple_price_cell
from link_epds import link_epds

ROOT = Path(__file__).resolve().parent.parent
WORKBOOK = Path(os.environ.get("MATERIALS_WORKBOOK", ROOT / "20261123_Fa\u00e7ade CO2 Calculator.xlsm"))
FIELDS = [
    "layer", "category", "materialType", "material", "oneClickMaterial",
    "defaultThickness", "editableThickness", "sharePerM2", "fireReaction",
    "thermalConductivity", "density", "massPerUnit", "unit",
    "gwpPerDeclaredUnit", "biogenicCarbon", "recycledContent",
    "country", "manufacturer", "epdNumber", "materialDetails", "lookupKey",
    "euroclassSource", "comments", "relevantInfo",
]


class DatabaseImportTest(unittest.TestCase):
    def test_epd_links_follow_ids_and_preserve_explicit_references(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            for name in ["EPD-008-007.pdf", "EPD-IES-0013373_002.pdf", "DAPcons\u00ae 100.237.pdf"]:
                (folder / name).write_bytes(b"test PDF")
            materials = [
                {"material": "Brick", "epdNumber": "EPD 008-007"},
                {"material": "Clay", "epdNumber": "EPD-IES-0013373_ 002"},
                {"material": "Timber", "epdNumber": "DAPcons\u00ae 100.237"},
                {"material": "Different product", "epdNumber": "Unknown"},
                {"material": "No EPD", "epdNumber": "N/A: Consulted 10/2026"},
                {"material": "Explicit", "epdNumber": "EPD 008-007", "epdPdf": "https://example.com/override.pdf"},
            ]
            result = link_epds(materials, folder)
            self.assertEqual(result["materials"], 3)
            self.assertEqual(result["pdfs"], 3)
            self.assertEqual(result["unmatched"], ["Unknown"])
            for material in materials[:3]:
                self.assertTrue((folder / unquote(material["epdPdf"].removeprefix("EPD/"))).is_file())
            self.assertNotIn("epdPdf", materials[3])
            self.assertNotIn("epdPdf", materials[4])
            self.assertEqual(materials[5]["epdPdf"], "https://example.com/override.pdf")
            materials[0]["epdNumber"] = "Unknown"
            link_epds(materials, folder)
            self.assertNotIn("epdPdf", materials[0], "Changed IDs must not retain an old automatic link")

    def test_epd_links_reject_ambiguous_names(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            for name in ["EPD-008-007.pdf", "EPD 008_007.pdf"]:
                (folder / name).touch()
            material = {"material": "Brick", "epdNumber": "EPD 008-007"}
            with self.assertRaisesRegex(ValueError, "Ambiguous EPD"):
                link_epds([material], folder)
            self.assertNotIn("epdPdf", material)

    def test_bundled_epd_links_cover_every_available_identifier(self):
        materials = json.loads((ROOT / "data" / "materials.json").read_text(encoding="utf-8"))["materials"]
        expected = json.loads(json.dumps(materials))
        result = link_epds(expected, ROOT / "EPD")
        self.assertEqual(result["unmatched"], [])
        self.assertEqual(materials, expected)
        for material in materials:
            if material.get("epdPdf", "").startswith("EPD/"):
                self.assertTrue((ROOT / unquote(material["epdPdf"])).is_file())

    @unittest.skipUnless(WORKBOOK.exists(), "Set MATERIALS_WORKBOOK to the source workbook")
    def test_every_excel_cell(self):
        workbook = openpyxl.load_workbook(
            WORKBOOK, data_only=True
        )
        try:
            columns = material_columns(workbook["Lists"])
            rows = [
                row for row in workbook["Lists"].iter_rows(
                    min_row=8, max_col=max(col for col in columns.values() if col), values_only=True
                ) if row[columns["material"] - 1]
            ]
            data = json.loads((ROOT / "data" / "materials.json").read_text(encoding="utf-8"))
            imported = [m for m in data["materials"] if m.get("source") != "application"]
            self.assertEqual(len(imported), len(rows))
            self.assertEqual(len({material["materialId"] for material in imported}), len(imported))
            self.assertTrue(all(material["materialId"] for material in imported))
            for row, material in zip(rows, imported):
                for key, col in columns.items():
                    if key == "materialId":
                        continue  # Website IDs are retained when Excel renumbers a product.
                    value = row[col - 1] if col else None
                    if isinstance(value, str):
                        value = value.replace("\xa0", " ").strip()
                    if key == "editableThickness":
                        value = bool(value)
                    value = MATERIAL_OVERRIDES.get(material["materialId"], {}).get(key, value)
                    self.assertEqual(material[key], value, f"{material['material']}: {key}")
                self.assertEqual(
                    material["conversionNumbers"],
                    MATERIAL_OVERRIDES.get(material["materialId"], {}).get(
                        "conversionNumbers", parse_conversion_numbers(material["relevantInfo"])),
                )
                self.assertIn("comments", material)
                self.assertIn("euroclassSource", material)
                self.assertIsNone(material["gwpTotal"], "Removed source total is not reused from the older database")
                self.assertIn("windowUValue", material)
            source_sheet = workbook["Lists"]
            for row, material in zip(
                (r for r in range(8, source_sheet.max_row + 1) if source_sheet.cell(r, columns["material"]).value), imported
            ):
                self.assertEqual(material["priceKeepSourceUnit"], purple_price_cell(source_sheet, row, columns["pricePerDeclaredUnit"]))
            supplements = [m for m in data["materials"] if m.get("source") == "application"]
            self.assertEqual(len(supplements), 1)
            self.assertEqual(supplements[0]["thermalRole"], "ventilated-air-gap")
            self.assertIsNone(supplements[0]["sharePerM2"])
        finally:
            workbook.close()

    def test_conversion_notation(self):
        for marker in ["no.", "no", "n\u00ba", "n\u00b0"]:
            self.assertEqual(parse_conversion_numbers(f"Use conversion {marker} 7"), [7])
        self.assertEqual(parse_conversion_numbers("Use conversion no. 8 then 9"), [8, 9])

    def test_header_mapping_handles_inserted_percentage_column(self):
        for filename, gwp_col, fire_col, count in [
            ("20261029_database_VSC.xlsm", 13, 8, 93),
            ("20261103_Fa\u00e7ade CO2 Calculator.xlsm", 14, 9, 100),
        ]:
            workbook = openpyxl.load_workbook(WORKBOOK.parent / filename, data_only=True)
            try:
                columns = material_columns(workbook["Lists"])
                self.assertEqual(columns["gwpPerDeclaredUnit"], gwp_col)
                self.assertEqual(columns["fireReaction"], fire_col)
                self.assertEqual(len(extract_materials(workbook["Lists"])), count)
                if count == 93:
                    self.assertIsNone(columns["sharePerM2"])
                else:
                    self.assertEqual(columns["sharePerM2"], 8)
            finally:
                workbook.close()

    def test_new_headers_and_removed_total(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        from extract_from_xlsx import FIELD_HEADERS
        headers = [FIELD_HEADERS[key] for key in FIELDS]
        for column, header in enumerate(headers, 1):
            sheet.cell(7, column, header)
        columns = material_columns(sheet)
        self.assertEqual(columns["comments"], 23)
        self.assertEqual(columns["euroclassSource"], 22)
        self.assertEqual(columns["relevantInfo"], 24)
        self.assertIsNone(columns["gwpTotal"])

    def test_new_declared_unit_and_transmittance_columns(self):
        from extract_from_xlsx import FIELD_HEADERS
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        keys = [key for key in FIELD_HEADERS if key != "gwpTotal"]
        values = {"materialId": "T_GZ_TEST", "material": "Glass", "unit": "m2", "thermalTransmittance": 1.1,
                  "thermalConductivity": "X", "serviceLife": 30, "pricePerDeclaredUnit": 45}
        for column, key in enumerate(keys, 1):
            sheet.cell(7, column, FIELD_HEADERS[key])
            sheet.cell(8, column, values.get(key))
        record = extract_materials(sheet)[0]
        for key, value in values.items():
            self.assertEqual(record[key], value)
        sheet.cell(7, keys.index("unit") + 1, "Unit")
        sheet.cell(7, keys.index("materialId") + 1, "ID lookup")
        self.assertEqual(extract_materials(sheet)[0], record, "Older Unit headers remain supported")
        for column, key in enumerate(keys, 1):
            sheet.cell(9, column, values.get(key))
        with self.assertRaisesRegex(ValueError, "duplicate material IDs"):
            extract_materials(sheet)
        workbook.close()

    def test_approved_pressure_plate_ids(self):
        from extract_from_xlsx import FIELD_HEADERS
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        for column, key in enumerate(FIELD_HEADERS, 1):
            sheet.cell(7, column, FIELD_HEADERS[key])
        for row, ((identifier, category, material), expected) in enumerate(PRESSURE_PLATE_IDS.items(), 8):
            values = {"materialId": identifier, "category": category, "material": material}
            for column, key in enumerate(FIELD_HEADERS, 1):
                sheet.cell(row, column, values.get(key))
            self.assertEqual(extract_materials(sheet)[-1]["materialId"], expected)
        workbook.close()

    def test_carbon_score_and_legacy_rank_headers_preserve_source_text(self):
        from extract_from_xlsx import FIELD_HEADERS
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        keys = list(FIELD_HEADERS)
        for column, key in enumerate(keys, 1):
            sheet.cell(7, column, FIELD_HEADERS[key])
        for row, score in enumerate(["High", "Very high", "Low", "Medum", "Very low", "X", None], 8):
            values = {"materialId": f"CARBON_{row}", "material": f"Material {row}", "rank": score}
            for column, key in enumerate(keys, 1):
                sheet.cell(row, column, values.get(key))
        expected = ["High", "Very high", "Low", "Medum", "Very low", "X", None]
        self.assertEqual([m["rank"] for m in extract_materials(sheet)], expected)
        sheet.cell(7, keys.index("rank") + 1, "Rank")
        self.assertEqual([m["rank"] for m in extract_materials(sheet)], expected)
        workbook.close()

    def test_price_header_units_and_purple_display_survive_import(self):
        from extract_from_xlsx import FIELD_HEADERS
        from openpyxl.styles import PatternFill
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        keys = list(FIELD_HEADERS)
        for column, key in enumerate(keys, 1):
            sheet.cell(7, column, "Price" if key == "pricePerDeclaredUnit" else FIELD_HEADERS[key])
        for row, identifier, price, color in [(8, "PRICE_KG", "31,36 \u20ac/kg", "FFA02B93"),
                                             (9, "PRICE_INVALID", "30,56 \u20ac/m4", "FFFFFF00")]:
            values = {"materialId": identifier, "material": identifier, "unit": "m3", "pricePerDeclaredUnit": price}
            for column, key in enumerate(keys, 1):
                sheet.cell(row, column, values.get(key))
            sheet.cell(row, keys.index("pricePerDeclaredUnit") + 1).fill = PatternFill("solid", fgColor=color)
        purple, ordinary = extract_materials(sheet)
        self.assertEqual(purple["pricePerDeclaredUnit"], "31,36 \u20ac/kg")
        self.assertTrue(purple["priceKeepSourceUnit"])
        self.assertEqual(ordinary["pricePerDeclaredUnit"], "30,56 \u20ac/m4")
        self.assertFalse(ordinary["priceKeepSourceUnit"])
        workbook.close()

    def test_reimport_preserves_pdf_only_for_matching_material_identity(self):
        import extract_from_xlsx as extractor
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet.title = "Lists"
        for column, key in enumerate(FIELDS, 1):
            sheet.cell(7, column, extractor.FIELD_HEADERS[key])
        material = {
            "layer": "Transparent", "category": "Glazing", "materialType": "Double glazed",
            "material": "Test glass", "country": "Spain", "unit": "m2",
            "comments": "Updated comments", "euroclassSource": "EPD",
        }
        for row, name in [(8, "Test glass"), (9, "Different glass"), (10, "Test glass")]:
            for column, key in enumerate(FIELDS, 1):
                value = name if key == "material" else material.get(key)
                sheet.cell(row, column, value)
        sheet.cell(9, FIELDS.index("epdNumber") + 1, "EPD-TEST")
        sheet.cell(10, FIELDS.index("oneClickMaterial") + 1, "Product B")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "data" / "materials.json"
            output.parent.mkdir()
            (root / "EPD").mkdir()
            (root / "EPD" / "EPD-TEST.pdf").write_bytes(b"test PDF")
            output.write_text(json.dumps({"materials": [{
                **material, "country": "spain", "comments": "Old comments", "windowUValue": 1.4,
                "epdPdf": "assets/epds/test-glass.pdf",
            }, {
                **material, "oneClickMaterial": "Product B", "windowUValue": 1.8,
                "epdPdf": "https://example.com/product-b.pdf",
            }]}), encoding="utf-8")
            with patch.object(extractor, "__file__", str(root / "tools" / "extract_from_xlsx.py")), \
                    patch.object(extractor.sys, "argv", ["extract", "unused.xlsm"]), \
                    patch.object(extractor.openpyxl, "load_workbook", return_value=workbook):
                extractor.main()
            imported = json.loads(output.read_text(encoding="utf-8"))["materials"]
            self.assertEqual(imported[0]["epdPdf"], "assets/epds/test-glass.pdf")
            self.assertEqual(imported[0]["windowUValue"], 1.4)
            self.assertEqual(imported[0]["comments"], "Updated comments")
            self.assertEqual(imported[0]["euroclassSource"], "EPD")
            self.assertEqual(imported[1]["epdPdf"], "EPD/EPD-TEST.pdf")
            self.assertIsNone(imported[1]["windowUValue"])
            self.assertEqual(imported[2]["windowUValue"], 1.8)
            self.assertEqual(imported[2]["epdPdf"], "https://example.com/product-b.pdf")
        workbook.close()


if __name__ == "__main__":
    unittest.main()
