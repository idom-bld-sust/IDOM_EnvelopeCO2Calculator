#!/usr/bin/env python3
"""Regenerate data/materials.json from the named Lists column headers.

Usage:
    python tools/extract_from_xlsx.py "20261123_Façade CO2 Calculator.xlsm"

Requires openpyxl (pip install openpyxl). Imports all material rows below
header row 7, including incomplete records. GWP uses the fossil A1-A3 column;
biogenic carbon and the unmodified GWP TOTAL column are stored separately.
Comments and Euroclass source are imported. The optional "% per m2" column is preserved, including
its "x" placeholders. Declared transmittance, service life and price are preserved when present.
Price text retains its source unit; purple price cells retain their source display in the cost breakdown.
App-only materials and editable window Uw values
and optional epdPdf references are preserved on reimport. PDFs in EPD/ are
linked by their filename and EPD Number / link. Existing transport metadata is retained for
compatibility, but the calculator no longer includes transport emissions.
Approved application overrides retain the 18 mm editable ceramic panel and enable
timber sandwich panel thickness editing without changing its declared EPD reference.
Approved pressure-plate ID corrections map the duplicated T_CW_01/02 to T_CW_05/06.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from link_epds import link_epds

try:
    import openpyxl
except ImportError:
    sys.exit("Missing dependency: pip install openpyxl")

CONVERSION_RE = re.compile(r"use conversion n(?:o\.?|[\u00ba\u00b0])\s*(\d+)(?:\s*then\s*(\d+))?", re.IGNORECASE)
MASS_PER_UNIT_HINT_RE = re.compile(r"[Uu]se mass per unit:\s*([\d.]+)")

# Material-specific assumptions transcribed from the source workbook's
# "Assumptions" sheet (cells B4:AD28), keyed by the exact material name used
# in the Lists sheet / materials.json. Each documents a value the original
# EPD didn't provide and how it was estimated, so re-running this script
# keeps the annotation attached to the right material.
MATERIAL_ASSUMPTIONS = {
    "High - Strength, Reinforced": {
        "en": "Thickness fixed at 0.2 m because reinforcement is calculated separately: GWP is pre-computed at 37.9 kgCO2e/m2 using a standardised 1.5% steel reinforcement share. Use the reinforced-concrete conversion helper for a different thickness.",
        "es": "Espesor fijado en 0.2 m porque el refuerzo se calcula aparte: el GWP está precalculado en 37.9 kgCO2e/m2 usando un 1.5% de refuerzo de acero estandarizado. Usa la ayuda de conversión de hormigón armado para un espesor distinto.",
    },
    "Low - Strength, Reinforced": {
        "en": "Thickness fixed at 0.2 m because reinforcement is calculated separately: GWP is pre-computed at 47.4 kgCO2e/m2 using a standardised 1.5% steel reinforcement share. Use the reinforced-concrete conversion helper for a different thickness.",
        "es": "Espesor fijado en 0.2 m porque el refuerzo se calcula aparte: el GWP está precalculado en 47.4 kgCO2e/m2 usando un 1.5% de refuerzo de acero estandarizado. Usa la ayuda de conversión de hormigón armado para un espesor distinto.",
    },
    "Medium - Strength, Reinforced": {
        "en": "Thickness fixed at 0.2 m because reinforcement is calculated separately: GWP is pre-computed at 48.5 kgCO2e/m2 using a standardised 1.5% steel reinforcement share. Use the reinforced-concrete conversion helper for a different thickness.",
        "es": "Espesor fijado en 0.2 m porque el refuerzo se calcula aparte: el GWP está precalculado en 48.5 kgCO2e/m2 usando un 1.5% de refuerzo de acero estandarizado. Usa la ayuda de conversión de hormigón armado para un espesor distinto.",
    },
    "Adobe block": {
        "en": "Thickness assumed at 0.2 m: the One Click LCA source data didn't include a thickness, so a standardised typical value was used.",
        "es": "Espesor asumido en 0.2 m: los datos de One Click LCA no incluían espesor, así que se usó un valor típico estandarizado.",
    },
    "Compressed earth block": {
        "en": "GWP assumed at 13.19 kgCO2e/m2, calculated as a standardised average across several comparable EPDs.",
        "es": "GWP asumido en 13.19 kgCO2e/m2, calculado como una media estandarizada a partir de varios EPDs comparables.",
    },
    "Stone cladding": {
        "en": "Thickness assumed at 0.1 m: a calculated average from One Click LCA, used as a standardised typical value.",
        "es": "Espesor asumido en 0.1 m: una media calculada de One Click LCA, usada como valor típico estandarizado.",
    },
    "Aluminium panel_EF": {
        "en": "Thickness assumed at 0.003 m: not specified in the source EPD, so a standardised typical value was used.",
        "es": "Espesor asumido en 0.003 m: no estaba especificado en el EPD de origen, así que se usó un valor típico estandarizado.",
    },
    "Precast Concrete": {
        "en": "Thickness assumed at 0.15 m: not specified in the source EPD, so a standardised typical value was used.",
        "es": "Espesor asumido en 0.15 m: no estaba especificado en el EPD de origen, así que se usó un valor típico estandarizado.",
    },
    "High - density stone": {
        "en": "Thickness assumed at 0.3 m: a calculated average from One Click LCA, used as a standardised typical value.",
        "es": "Espesor asumido en 0.3 m: una media calculada de One Click LCA, usada como valor típico estandarizado.",
    },
    "Aluminium panel": {
        "en": "Thickness assumed at 0.003 m (not specified in the source EPD) and mass assumed at 10 kg/m2, both standardised typical values.",
        "es": "Espesor asumido en 0.003 m (no especificado en el EPD de origen) y masa asumida en 10 kg/m2, ambos valores típicos estandarizados.",
    },
    "Stone": {
        "en": "Thickness assumed at 0.1 m: a calculated average from One Click LCA, used as a standardised typical value.",
        "es": "Espesor asumido en 0.1 m: una media calculada de One Click LCA, usada como valor típico estandarizado.",
    },
    "Fabric": {
        "en": "Mass assumed at 1.025 kg/m2 and GWP assumed at 12.19 kgCO2e/m2, both calculated as standardised averages across several comparable EPDs.",
        "es": "Masa asumida en 1.025 kg/m2 y GWP asumido en 12.19 kgCO2e/m2, ambos calculados como medias estandarizadas a partir de varios EPDs comparables.",
    },
    "Structural steel": {
        "en": "Mass assumed at 15 kg/m2: not specified in the source EPD, so a standardised typical value was used.",
        "es": "Masa asumida en 15 kg/m2: no estaba especificada en el EPD de origen, así que se usó un valor típico estandarizado.",
    },
    "PVC": {
        "en": "Mass assumed at 4 kg/m2: not specified in the source EPD, so a standardised typical value was used.",
        "es": "Masa asumida en 4 kg/m2: no estaba especificada en el EPD de origen, así que se usó un valor típico estandarizado.",
    },
}

HEADER_ROW = 7
FIRST_DATA_ROW = HEADER_ROW + 1

FIELD_HEADERS = {
    "materialId": "ID",
    "layer": "Layer",
    "category": "Category",
    "materialType": "Material type",
    "material": "Material",
    "oneClickMaterial": "Material name",
    "defaultThickness": "Default Thickness",
    "editableThickness": "Editable Thickness?",
    "sharePerM2": "% per m2",
    "fireReaction": "Euroclass reaction to fire2",
    "thermalTransmittance": "Transmitance (U)",
    "thermalConductivity": "Conductivity (W/mK)",
    "density": "Density (kg/m3)",
    "massPerUnit": "Mass per m2 or unit (kg/m2)",
    "unit": "Declared unit",
    "rank": "Carbon score",
    "gwpPerDeclaredUnit": "GWP (fossil) A1-A3 [KgCO2e/declared unit]",
    "biogenicCarbon": "Biogenic carbon (kgCO2e)",
    "gwpTotal": "GWP TOTAL (kg CO2e/declared unit)",
    "recycledContent": "Recycled content (%)",
    "serviceLife": "Service Life (years)",
    "pricePerDeclaredUnit": "price \u20ac/ declared unit",
    "country": "Country",
    "manufacturer": "Manufacturer",
    "epdNumber": "EPD Number / link",
    "materialDetails": "Material Details",
    "lookupKey": "LookupKey",
    "euroclassSource": "Euroclass source",
    "comments": "Comments",
    "relevantInfo": "Relevant info for conversion",
}

TRANSPORT_FIRST_ROW = 22
TRANSPORT_LAST_ROW = 28
TRANSPORT_MODE_COL = 22  # V
TRANSPORT_FACTOR_COL = 23  # W

MATERIAL_OVERRIDES = {
    "O_EF_22": {
        "defaultThickness": 0.018,
        "editableThickness": True,
        "relevantInfo": "Thickness: 0,018m, Mass per unit: 31,6  kg/m2",
    },
    "O_ML_09": {"editableThickness": True},
    "O_ML_15": {"conversionNumbers": [1]},
    "O_ML_16": {"conversionNumbers": [1]},
}

PRESSURE_PLATE_IDS = {
    ("T_CW_01", "Curtain wall other elements", "Aluminium pressure plates"): "T_CW_05",
    ("T_CW_02", "Curtain wall other elements", "Aluminium pressure plates recycled"): "T_CW_06",
}


def parse_conversion_numbers(details):
    if not details:
        return []
    numbers = []
    for m in CONVERSION_RE.finditer(details):
        numbers.append(int(m.group(1)))
        if m.group(2):
            numbers.append(int(m.group(2)))
    return numbers


def material_columns(ws):
    normalize = lambda value: " ".join(str(value or "").split()).lower()
    headers = {
        normalize(cell.value): cell.column
        for cell in next(ws.iter_rows(min_row=HEADER_ROW, max_row=HEADER_ROW))
        if cell.value is not None
    }
    columns = {}
    for key, header in FIELD_HEADERS.items():
        column = headers.get(normalize(header))
        if column is None and key == "materialId":
            column = headers.get(normalize("ID lookup"))
        if column is None and key == "relevantInfo":
            column = headers.get(normalize("Relevant info"))
        if column is None and key == "unit":
            column = headers.get(normalize("Unit"))
        if column is None and key == "pricePerDeclaredUnit":
            column = headers.get(normalize("Price"))
        if column is None and key == "rank":
            column = headers.get(normalize("Rank"))
        if column is None and key not in {
            "sharePerM2", "gwpTotal", "euroclassSource", "comments",
            "thermalTransmittance", "serviceLife", "pricePerDeclaredUnit",
            "materialId",
            "rank",
        }:
            raise ValueError(f"Lists is missing the required column: {header}")
        columns[key] = column
    return columns


def purple_price_cell(ws, row, column):
    if column is None:
        return False
    fill = ws.cell(row, column).fill
    if fill.patternType != "solid":
        return False
    color = fill.fgColor
    if color.type == "rgb":
        rgb = color.rgb[-6:]
    elif color.type == "theme" and ws.parent.loaded_theme:
        scheme = ET.fromstring(ws.parent.loaded_theme).find(
            ".//{http://schemas.openxmlformats.org/drawingml/2006/main}clrScheme"
        )
        rgb = list(scheme[color.theme])[0].get("val")
    else:
        return False
    return rgb.upper() == "A02B93"


def extract_materials(ws):
    columns = material_columns(ws)
    materials = []
    for row_number, row in enumerate(ws.iter_rows(
        min_row=FIRST_DATA_ROW, max_col=max(col for col in columns.values() if col), values_only=True
    ), FIRST_DATA_ROW):
        material_name = row[columns["material"] - 1]
        if not material_name:
            continue
        record = {}
        for key, col in columns.items():
            value = row[col - 1] if col else None
            if isinstance(value, str):
                value = value.replace("\xa0", " ").strip()
            record[key] = value
        record["materialId"] = PRESSURE_PLATE_IDS.get(
            (record["materialId"], record["category"], record["material"]), record["materialId"]
        )
        # "Use conversion no. N" annotations live in the "Relevant info" column,
        # not "Material Details" (verified against the source workbook).
        record["conversionNumbers"] = parse_conversion_numbers(record.get("relevantInfo"))
        record["usesMassPerUnitHint"] = bool(MASS_PER_UNIT_HINT_RE.search(record.get("relevantInfo") or ""))
        record["editableThickness"] = bool(record.get("editableThickness"))
        # The updated workbook is authoritative; legacy material-name assumptions
        # can describe different thicknesses or products with the same name.
        record["assumptionNote"] = None
        record["priceKeepSourceUnit"] = purple_price_cell(ws, row_number, columns["pricePerDeclaredUnit"])
        materials.append(record)
    identifiers = [material["materialId"] for material in materials if material["materialId"] is not None]
    if columns["materialId"] is not None and len(identifiers) != len(materials):
        raise ValueError("Lists contains a material without an ID")
    if any(not isinstance(identifier, str) or not identifier for identifier in identifiers):
        raise ValueError("Lists material IDs must be nonempty strings")
    if len(identifiers) != len(set(identifiers)):
        raise ValueError("Lists contains duplicate material IDs")
    return materials


def extract_transport_factors(ws):
    factors = []
    for row in range(TRANSPORT_FIRST_ROW, TRANSPORT_LAST_ROW + 1):
        mode = ws.cell(row, TRANSPORT_MODE_COL).value
        factor = ws.cell(row, TRANSPORT_FACTOR_COL).value
        if mode and factor is not None:
            factors.append({"mode": mode, "emissionFactorKgCO2ePerTonKm": factor})
    return factors


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    xlsx_path = Path(sys.argv[1])
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    ws = wb["Lists"]
    out_path = Path(__file__).resolve().parent.parent / "data" / "materials.json"
    previous = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {}
    materials = extract_materials(ws)
    identity = lambda m: tuple(m.get(key) for key in ["layer", "category", "materialType", "material"]) + (
        str(m.get("country") or "").casefold(),
    )
    old_materials = {}
    for old in previous.get("materials", []):
        old_materials.setdefault(identity(old), []).append(old)
        if (old.get("layer"), old.get("category"), old.get("materialType"), old.get("material")) == (
            "Shading", "Shading", "Textile", "Textile",
        ):
            renamed = {
                "S-P-01098": "High tenacity polyester fabric",
                "EPD-SER-20240199-IBI1-EN": "PTFE",
            }.get(old.get("epdNumber"))
            if renamed:
                old_materials.setdefault(identity({**old, "material": renamed}), []).append(old)
    for material in materials:
        matches = old_materials.get(identity(material), [])
        if len(matches) > 1:
            matches = [old for old in matches if old.get("oneClickMaterial") == material.get("oneClickMaterial")]
        if len(matches) > 1:
            raise ValueError(f"Ambiguous previous material: {material['material']}")
        old = matches[0] if matches else {}
        if old.get("materialId"):
            material["materialId"] = old["materialId"]
        overrides = MATERIAL_OVERRIDES.get(material.get("materialId"), {})
        for key, value in overrides.items():
            if material.get(key) != value:
                print(f"Applied approved override {material['materialId']}: {key} = {value}")
        material.update(overrides)
        material["windowUValue"] = old.get("windowUValue")
        if "epdPdf" in old:
            material["epdPdf"] = old["epdPdf"]
    identifiers = [m["materialId"] for m in materials if m["materialId"] is not None]
    if len(identifiers) != len(set(identifiers)):
        raise ValueError("Workbook IDs conflict with existing website material IDs")
    supplements = [m for m in previous.get("materials", []) if m.get("source") == "application"]
    for supplement in supplements:
        supplement.setdefault("sharePerM2", None)
        supplement.setdefault("comments", None)
        supplement.setdefault("euroclassSource", None)
        supplement.setdefault("thermalTransmittance", None)
        supplement.setdefault("serviceLife", None)
        supplement.setdefault("pricePerDeclaredUnit", None)
        supplement.setdefault("materialId", None)
        supplement.setdefault("rank", None)
        supplement.setdefault("priceKeepSourceUnit", False)
        if supplement.get("thermalRole") == "ventilated-air-gap":
            supplement["pricePerDeclaredUnit"] = 0
    if not any(m.get("thermalRole") == "ventilated-air-gap" for m in supplements):
        gap = {key: None for key in FIELD_HEADERS}
        gap.update({
            "layer": "Opaque", "category": "Air gap", "materialType": "Air",
            "material": "Ventilated air gap", "editableThickness": False,
            "unit": "m2", "gwpPerDeclaredUnit": 0, "country": "",
            "lookupKey": "Ventilated air gap|", "conversionNumbers": [],
            "usesMassPerUnitHint": False, "assumptionNote": None, "windowUValue": None,
            "source": "application", "thermalRole": "ventilated-air-gap",
            "pricePerDeclaredUnit": 0, "priceKeepSourceUnit": False,
            "materialDetails": "Well-ventilated air cavity: thermal boundary, not a manufactured product.",
            "relevantInfo": "Order layers from inside to outside. ISO 6946: omit the well-ventilated cavity and all exterior layers; use still-air exterior surface resistance. Confirm ventilation openings exceed 1500 mm2 per metre for a vertical cavity.",
        })
        supplements.append(gap)
    materials.extend(supplements)

    data = {
        "materials": materials,
        **({"materialClasses": previous["materialClasses"]} if "materialClasses" in previous else {}),
        "transportFactors": previous.get("transportFactors", []),
        "reinforcedConcreteAssumptions": previous.get("reinforcedConcreteAssumptions", {
            "steelSharePercent": 1.5,
            "steelGwpPerKg": 0.62,
        }),
    }

    epd_folder = out_path.parent.parent / "EPD"
    if epd_folder.is_dir():
        result = link_epds(data["materials"], epd_folder)
        print(f"Linked {result['materials']} materials to {result['pdfs']} EPD PDFs")
        for identifier in result["unmatched"]:
            print(f"No matching EPD PDF: {identifier}")
    out_path.write_text(json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(data['materials'])} materials and {len(data['transportFactors'])} transport factors to {out_path}")


if __name__ == "__main__":
    main()
