#!/usr/bin/env python3
"""Convert an ILCD+EPD JSON file into a data/materials.json record using lcax.

Requires: pip install lcax

Usage:
    python3 tools/import_from_ilcd.py path/to/epd_ilcd.json \\
        --category "Insulation" --layer "Opaque" --country "Spain" \\
        --unit m2 --conversion 1

This does not write to data/materials.json automatically — it prints the
record so you can review it, then paste it into the "materials" array (or
add it through the app's "Materials database" tab and use its JSON import).
"""
import argparse
import json
import sys
from pathlib import Path

try:
    from lcax import convert_ilcd, ImpactCategoryKey, LifeCycleModule
except ImportError:
    sys.exit("Missing dependency: pip install lcax")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ilcd_file", type=Path, help="Path to an ILCD+EPD formatted JSON export")
    parser.add_argument("--layer", default="", help="Opaque / Transparent / Shading")
    parser.add_argument("--category", default="", help="Material category, e.g. Insulation")
    parser.add_argument("--country", default="Spain")
    parser.add_argument("--unit", default=None, help="Override declared unit if lcax doesn't expose one directly")
    parser.add_argument("--conversion", type=int, action="append", default=[], help="Conversion number(s) to tag this material with (repeatable)")
    args = parser.parse_args()

    epd = convert_ilcd(args.ilcd_file.read_text())

    gwp_a1a3 = None
    try:
        gwp_a1a3 = epd.impacts[ImpactCategoryKey.GWP][LifeCycleModule.A1A3]
    except (KeyError, AttributeError):
        pass

    # lcax's `Unit` enum stringifies as "Unit.M3" etc; map to the lowercase
    # unit strings used throughout data/materials.json (kg, m2, m3, unit, m).
    UNIT_MAP = {"KG": "kg", "M2": "m2", "M3": "m3", "PCS": "unit", "M": "m"}
    declared_unit = None
    if getattr(epd, "declared_unit", None) is not None:
        enum_name = str(epd.declared_unit).split(".")[-1]
        declared_unit = UNIT_MAP.get(enum_name, enum_name.lower())

    record = {
        "layer": args.layer,
        "category": args.category,
        "material": getattr(epd, "name", "") or "",
        "defaultThickness": None,
        "editableThickness": False,
        "density": None,
        "massPerUnit": None,
        "country": args.country,
        "unit": args.unit or declared_unit or "",
        "gwpPerDeclaredUnit": gwp_a1a3,
        "oneClickMaterial": "",
        "manufacturer": getattr(epd, "manufacturer", "") or "",
        "epdNumber": getattr(epd, "id", "") or "",
        "materialDetails": getattr(epd, "comment", "") or "",
        "relevantInfo": "Imported from ILCD via lcax.convert_ilcd(). Verify thickness/density/mass manually.",
        "lookupKey": f"{getattr(epd, 'name', '')}|{args.country}",
        "conversionNumbers": args.conversion,
    }

    print(json.dumps(record, indent=2, ensure_ascii=False))
    print("\n# Review the fields above (thickness/density/mass are not provided by ILCD and", file=sys.stderr)
    print("# must be filled in manually), then add this record via the app's Materials", file=sys.stderr)
    print("# database tab (Import JSON) or paste it into data/materials.json directly.", file=sys.stderr)


if __name__ == "__main__":
    main()
