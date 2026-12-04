#!/usr/bin/env python3
"""Import the workbook Catalogue/Catalogo sheet into data/catalogue.json.

Usage: python tools/extract_catalogue_from_xlsx.py "20261123_Façade CO2 Calculator.xlsm"

The ID-based layout has titles in C and material identities in B:E.
Earlier layouts have titles in B and identities in A:D or B:E.
Unspecified quantities and facade area shares remain null, including quantities
for materials declared per m2. Cached formula errors in the
copied records are not used; material identity is resolved against Lists.
Duplicate product labels are resolved using the Material name column.
The ID-based layout resolves products against Lists and maps Air gap placeholders
to the application's ventilated air gap. Column G specifies continuous coverage,
perforation or actual-width slat geometry; unrecognized instructions stop import.
Slat instructions may also specify a material perforation percentage.
Unspecified products are retained as incomplete layers, not guessed from a
title. Reimporting is deterministic. Approved November migrations rename ceramic
shading and photovoltaic panels and fill empty wood shading with Plywood shading;
generic aluminium substructure rows use the approved heavy facade/shading category.
"""
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

import openpyxl

from extract_from_xlsx import extract_materials


def clean(value):
    return value.replace("\xa0", " ").strip() if isinstance(value, str) else value


def current_identity(identity, materials):
    keys = ("layer", "category", "materialType", "material")
    old = tuple(identity[key] for key in keys)
    if any(all((material.get(key) or "") == value for key, value in identity.items()) for material in materials):
        return identity
    replacements = {
        ("Shading", "Shading", "Wood/timber", ""):
            ("Shading", "Shading", "Wood/timber", "Plywood shading"),
        ("Shading", "Shading", "Ceramic", "Ceramic shading"):
            ("Shading", "Shading", "Ceramic lattice", "Ceramic lattice"),
        ("Shading", "Shading", "Other", "Photovoltaic glass panels"):
            ("Shading", "Shading", "Other", "Building Integrated Photovoltaic BIPV"),
        ("Opaque", "Substructure", "Metal", "Aluminium subestructure"):
            ("Opaque", "Substructure heavy facade/shading", "Metal", "Aluminium subestructure"),
    }
    return dict(zip(keys, replacements[old])) if old in replacements else identity


def shading_instruction(value):
    if not isinstance(value, str):
        raise ValueError(f"Invalid catalogue instruction: {value}")
    continuous = re.fullmatch(
        r"Continuous\.\s*Shading share (\d+(?:[.,]\d+)?)%(?:\.\s*(\d+(?:[.,]\d+)?)% holes)?",
        value, re.IGNORECASE,
    )
    if continuous:
        share, holes = continuous.groups()
        share = float(share.replace(",", "."))
        holes = float(holes.replace(",", ".")) if holes is not None else None
        if not 0 <= share <= 100 or holes is not None and not 0 <= holes <= 100:
            raise ValueError(f"Invalid shading percentages: {value}")
        return {"type": "continuous", "depthMode": "real"}, share, holes
    slats = re.fullmatch(
        r"(Vertical|Horizontal) slats every (\d+(?:[.,]\d+)?)\s*(cm|m);\s*(\d+(?:[.,]\d+)?)\s*(cm|m) depth(?:\.\s*(\d+(?:[.,]\d+)?)% holes)?",
        value, re.IGNORECASE,
    )
    if slats:
        direction, spacing, spacing_unit, depth, depth_unit, holes = slats.groups()
        spacing = float(spacing.replace(",", ".")) / (100 if spacing_unit.lower() == "cm" else 1)
        depth = float(depth.replace(",", ".")) / (100 if depth_unit.lower() == "cm" else 1)
        holes = float(holes.replace(",", ".")) if holes is not None else None
        if holes is not None and not 0 <= holes <= 100:
            raise ValueError(f"Invalid shading percentages: {value}")
        if not all(0 < number <= 5 and abs(number / 0.05 - round(number / 0.05)) < 1e-8
                   for number in [spacing, depth]):
            raise ValueError(f"Invalid slat dimensions: {value}")
        return {
            "type": "slats", "depthMode": "real", "orientation": direction.lower(),
            "spacing": spacing, "depth": depth, "angle": 0,
        }, None, holes
    raise ValueError(f"Unrecognized catalogue instruction: {value}")


def extract_catalogue(workbook):
    sheets = [
        sheet for sheet in workbook
        if unicodedata.normalize("NFKD", sheet.title).encode("ascii", "ignore")
        .decode().lower() in {"catalogue", "catalogo"}
    ]
    if len(sheets) != 1:
        raise ValueError("Expected one Catalogue/Catalogo sheet")
    sheet = sheets[0]
    has_ids = clean(sheet.cell(2, 1).value) == "ID"
    materials = extract_materials(workbook["Lists"])
    by_id = {material["materialId"]: material for material in materials if material.get("materialId")}
    entries = []
    current = None
    for row in sheet.iter_rows(max_col=24):
        values = [clean(cell.value) for cell in row]
        layers = {"Opaque", "Transparent", "Shading"}
        gap = has_ids and values[:6] == ["Air gap"] * 6
        start = 0 if values[0] in layers else 1 if values[1] in layers else None
        if gap:
            start = 1
        title = values[2] if has_ids and values[0] is None and values[1] is None else (
            values[1] if not has_ids and values[0] is None else None
        )
        if start is None and not title:
            if has_ids and values[0] is not None and row[0].row != 2:
                raise ValueError(f"Unrecognized catalogue row {row[0].row}")
            continue
        if start is None:
            if any(value is not None for value in values[3 if has_ids else 2:]):
                raise ValueError(f"Unrecognized catalogue row {row[0].row}")
            current = {
                "id": -int.from_bytes(hashlib.sha256(title.encode("utf-8")).digest()[:6], "big"),
                "title": title,
                "description": "",
                "imageUrl": None,
                "rows": [],
                "functionalUnitLabel": "m\u00b2",
                "functionalUnitArea": 1,
                "facadeShares": None,
                "totalFacadeArea": None,
                "locked": False,
                "source": "excel",
                "sourceSheet": sheet.title,
                "sourceRow": row[0].row,
            }
            entries.append(current)
            continue
        if current is None:
            raise ValueError(f"Material row {row[0].row} has no catalogue title")
        identity = dict(zip(["layer", "category", "materialType", "material"], [
            value or "" for value in values[start:start + 4]
        ]))
        if gap:
            identity = {
                "layer": "Opaque", "category": "Air gap", "materialType": "Air",
                "material": "Ventilated air gap",
            }
        else:
            identity = current_identity(identity, materials)
        matches = [
            material for material in materials
            if all((material.get(key) or "") == value for key, value in identity.items())
        ]
        if has_ids and not gap:
            product = by_id.get(values[0])
            if product is None or product not in matches:
                raise ValueError(f"Catalogue row {row[0].row}: ID does not match Lists material: {values[0]}")
            if len(matches) > 1:
                identity["oneClickMaterial"] = product["oneClickMaterial"]
            matches = [product]
        if len(matches) > 1:
            product_matches = [
                material for material in matches
                if material.get("oneClickMaterial") == values[start + 4]
            ]
            if len(product_matches) == 1:
                identity["oneClickMaterial"] = product_matches[0]["oneClickMaterial"]
                matches = product_matches
        if len(matches) > 1:
            countries = {str(value).lower() for value in values[16:19] if value is not None}
            matches = [material for material in matches if (material.get("country") or "").lower() in countries]
        if identity["material"] and len(matches) != 1 and not gap:
            raise ValueError(f"Catalogue row {row[0].row}: expected one Lists material for {identity}")
        identity["country"] = matches[0].get("country") or "" if matches else ""
        thickness = None if has_ids else values[start + 5]
        record = {
            "id": len(current["rows"]) + 1,
            **identity,
            "quantity": None,
            "thickness": thickness if isinstance(thickness, (int, float)) and not isinstance(thickness, bool) else None,
            "conversionInputs": {},
            "reinforcedConcreteInputs": {},
            "sourceRow": row[0].row,
        }
        if has_ids and values[6] is not None:
            if identity["layer"] != "Shading" or identity["category"] != "Shading":
                raise ValueError(f"Catalogue row {row[0].row}: shading instruction on a non-shading material")
            settings, share, holes = shading_instruction(values[6])
            if "shading" in current and current["shading"] != settings:
                raise ValueError(f"Catalogue row {row[0].row}: conflicting shading instructions")
            current["shading"] = settings
            if share is not None:
                if current["facadeShares"] is not None and current["facadeShares"]["Shading"] != share:
                    raise ValueError(f"Catalogue row {row[0].row}: conflicting shading shares")
                current["facadeShares"] = {"Shading": share}
            if holes is not None:
                record["holesPercent"] = holes
            record["sourceComment"] = values[6]
        current["rows"].append(record)
    if len({entry["id"] for entry in entries}) != len(entries):
        raise ValueError("Duplicate catalogue titles")
    for entry in entries:
        if entry["facadeShares"] is not None:
            opaque = any(row["layer"] == "Opaque" for row in entry["rows"])
            transparent = any(row["layer"] == "Transparent" for row in entry["rows"])
            entry["facadeShares"].update({
                "Opaque": (50 if transparent else 100) if opaque else 0,
                "Transparent": (50 if opaque else 100) if transparent else 0,
            })
        entry["sourceVersion"] = hashlib.sha256(
            json.dumps(entry, ensure_ascii=False, sort_keys=True).encode("utf-8")
        ).hexdigest()
    return entries


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    workbook = openpyxl.load_workbook(sys.argv[1], data_only=True)
    try:
        entries = extract_catalogue(workbook)
    finally:
        workbook.close()
    out = Path(__file__).resolve().parent.parent / "data" / "catalogue.json"
    out.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(entries)} catalogue entries ({sum(len(item['rows']) for item in entries)} material rows) to {out}")


if __name__ == "__main__":
    main()
