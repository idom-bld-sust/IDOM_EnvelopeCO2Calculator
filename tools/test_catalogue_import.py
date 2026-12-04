"""Verify the catalogue import against the workbook without inventing inputs."""
import json
import os
import unittest
from pathlib import Path

import openpyxl

from extract_catalogue_from_xlsx import extract_catalogue, shading_instruction, shading_instruction
from extract_from_xlsx import extract_materials

ROOT = Path(__file__).resolve().parent.parent
WORKBOOK = Path(os.environ.get("MATERIALS_WORKBOOK", ROOT / "20261123_Fa\u00e7ade CO2 Calculator.xlsm"))


@unittest.skipUnless(WORKBOOK.exists(), "Set MATERIALS_WORKBOOK to the source workbook")
class CatalogueImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workbook = openpyxl.load_workbook(WORKBOOK, data_only=True)

    @classmethod
    def tearDownClass(cls):
        cls.workbook.close()

    def test_exact_import_and_stable_ids(self):
        entries = extract_catalogue(self.workbook)
        bundled = json.loads((ROOT / "data" / "catalogue.json").read_text(encoding="utf-8"))
        self.assertEqual(entries, bundled)
        self.assertEqual(entries, extract_catalogue(self.workbook))
        self.assertEqual(len(entries), 26)
        self.assertEqual(len({entry["id"] for entry in entries}), 26)
        self.assertEqual(sum(len(entry["rows"]) for entry in entries), 92)
        self.assertEqual(entries[0]["title"], "Curtain wall aluminium system")
        self.assertEqual(entries[-1]["title"], "ETICS timber sandwich panel+ rock wool+ lime mortar")
        first = entries[0]["rows"][0]
        self.assertEqual(first["material"], "Aluminium profiles")
        self.assertEqual(first["category"], "Curtain wall moullions and transoms")
        self.assertEqual(first["layer"], "Transparent")
        self.assertEqual(first["country"], "Spain")
        self.assertIsNone(first["quantity"])
        self.assertIsNone(first["thickness"])
        for entry in entries:
            if entry["facadeShares"] is not None:
                self.assertEqual(entry["facadeShares"], {"Opaque": 0, "Transparent": 100, "Shading": 100})
            self.assertIsNone(entry["totalFacadeArea"])
            self.assertNotIn("gwpTotal", entry)
            self.assertNotIn("#VALUE!", json.dumps(entry))
        missing = [row for entry in entries for row in entry["rows"] if not row["material"]]
        self.assertEqual(missing, [])
        wooden = [row for entry in entries for row in entry["rows"] if row["material"] == "Plywood shading"]
        self.assertEqual(len(wooden), 3)
        self.assertTrue(all(row["material"] == "Plywood shading" and row["country"] == "Spain" for row in wooden))

    def test_every_catalogue_layer_preserves_identity_and_order(self):
        entries = extract_catalogue(self.workbook)
        imported = [row for entry in entries for row in entry["rows"]]
        source = [
            (row[0].row, row[0].value, [str(cell.value or "").strip() for cell in row[1:5]])
            for row in self.workbook["Catalogue"].iter_rows(max_col=6)
            if row[1].value in {"Opaque", "Transparent", "Shading", "Air gap"}
        ]
        by_id = {material["materialId"]: material for material in extract_materials(self.workbook["Lists"])}
        self.assertEqual(len(source), len(imported))
        for actual, (number, identifier, identity) in zip(imported, source):
            if identifier == "Air gap":
                identity = ["Opaque", "Air gap", "Air", "Ventilated air gap"]
            else:
                self.assertEqual(identity, [by_id[identifier][key] for key in ["layer", "category", "materialType", "material"]])
            self.assertEqual(actual["sourceRow"], number)
            self.assertEqual([actual[key] for key in ["layer", "category", "materialType", "material"]], identity)
            self.assertIsNone(actual["quantity"])

    def test_duplicate_textiles_resolve_the_exact_source_product(self):
        sheet = self.workbook["Catalogue"]
        original = [sheet.cell(4, column).value for column in range(1, 7)]
        textiles = [m for m in extract_materials(self.workbook["Lists"]) if m["material"] == "Textile"]
        try:
            for material in textiles:
                values = [material[key] for key in ["materialId", "layer", "category", "materialType", "material", "oneClickMaterial"]]
                for column, value in enumerate(values, 1):
                    sheet.cell(4, column, value)
                entry = extract_catalogue(self.workbook)[0]["rows"][0]
                self.assertEqual(entry["oneClickMaterial"], material["oneClickMaterial"])
        finally:
            for column, value in enumerate(original, 1):
                sheet.cell(4, column).value = value

    def test_column_g_applies_geometry_shares_and_perforation(self):
        entries = extract_catalogue(self.workbook)
        comments = [(entry, row) for entry in entries for row in entry["rows"] if row.get("sourceComment")]
        self.assertEqual(len(comments), 8)
        self.assertEqual(sum(entry.get("shading", {}).get("type") == "slats" for entry in entries), 8)
        for entry, row in comments:
            text = self.workbook["Catalogue"].cell(row["sourceRow"], 7).value
            self.assertEqual(row["sourceComment"], text)
            if text.startswith("Vertical"):
                self.assertEqual(entry["shading"], {
                    "type": "slats", "depthMode": "real", "orientation": "vertical",
                    "spacing": 1, "depth": 0.3, "angle": 0,
                })
            else:
                self.assertEqual(entry["shading"]["type"], "continuous")
                self.assertEqual(entry["facadeShares"]["Shading"], 100)
            if "50% holes" in text:
                self.assertEqual(row["holesPercent"], 50)
            elif ". 0% holes" in text:
                self.assertEqual(row["holesPercent"], 0)
        gaps = [row for entry in entries for row in entry["rows"] if row["material"] == "Ventilated air gap"]
        self.assertEqual(len(gaps), 6)

    def test_slats_accept_independent_perforation_and_reject_invalid_percentages(self):
        for percent in [0, 50, 100]:
            settings, share, holes = shading_instruction(f"Vertical slats every 1m; 30cm depth. {percent}% holes")
            self.assertEqual(settings["spacing"], 1)
            self.assertEqual(settings["depth"], 0.3)
            self.assertIsNone(share)
            self.assertEqual(holes, percent)
        with self.assertRaisesRegex(ValueError, "Invalid shading percentages"):
            shading_instruction("Vertical slats every 1m; 30cm depth. 101% holes")

    def test_older_shifted_catalogue_layout_is_supported(self):
        workbook = openpyxl.load_workbook(WORKBOOK.parent / "20261029_database_VSC.xlsm", data_only=True)
        try:
            entries = extract_catalogue(workbook)
            self.assertEqual(len(entries), 2)
            self.assertEqual([len(entry["rows"]) for entry in entries], [1, 0])
            self.assertEqual(entries[0]["rows"][0]["material"], "Aluminium profiles")
        finally:
            workbook.close()

    def test_rejects_unmatched_material_instead_of_guessing(self):
        sheet = self.workbook["Catalogue"]
        original = sheet["E4"].value
        try:
            sheet["E4"] = "Unlisted product"
            with self.assertRaisesRegex(ValueError, "ID does not match Lists material"):
                extract_catalogue(self.workbook)
        finally:
            sheet["E4"] = original


class ShadingInstructionTest(unittest.TestCase):
    def test_rejects_unknown_instructions_and_invalid_values(self):
        for text in ["Continuous. Shading share 101%", "Continuous. Shading share 100%. 120% holes",
                     "Vertical slats every 0m; 60cm depth", "Vertical slats every 2m; 61cm depth",
                     "Continuous but unspecified coverage"]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                shading_instruction(text)


if __name__ == "__main__":
    unittest.main()
