#!/usr/bin/env python3
"""Link data/materials.json to existing EPD PDFs by EPD Number / link.

Run python tools/link_epds.py after adding PDFs. No PDF is copied or modified.
Excel reimport also runs this linking step when the EPD folder is present.
"""
import json
import re
import unicodedata
from pathlib import Path
from urllib.parse import quote


def epd_key(value):
    value = unicodedata.normalize("NFKC", value).strip().casefold()
    value = re.sub(r"\.pdf$", "", value)
    return re.sub(r"[\s_-]+", "", value)


def link_epds(materials, folder):
    if not folder.is_dir():
        raise FileNotFoundError(f"EPD directory not found: {folder}")
    files = sorted(path for path in folder.rglob("*") if path.is_file() and path.suffix.casefold() == ".pdf")
    index = {}
    for path in files:
        key = epd_key(path.name)
        if key in index:
            raise ValueError(f"Ambiguous EPD identifier: {index[key].name} / {path.name}")
        index[key] = path
    used = set()
    linked = 0
    unmatched = set()
    for material in materials:
        reference = material.get("epdPdf")
        if reference is not None and not isinstance(reference, str):
            raise ValueError(f"Invalid PDF reference for {material.get('material')}")
        if reference and not reference.startswith("EPD/"):
            continue
        identifier = material.get("epdNumber")
        if identifier is None:
            identifier = ""
        if not isinstance(identifier, str):
            raise ValueError(f"Invalid EPD identifier for {material.get('material')}")
        identifier = identifier.strip()
        available = identifier and not re.match(r"n\s*/\s*a\b", identifier, re.IGNORECASE)
        path = index.get(epd_key(identifier)) if available else None
        if path:
            material["epdPdf"] = "EPD/" + quote(path.relative_to(folder).as_posix(), safe="/")
            used.add(path)
            linked += 1
        else:
            if reference:
                del material["epdPdf"]
            if available:
                unmatched.add(identifier)
    return {
        "materials": linked,
        "pdfs": len(used),
        "unused": [path.relative_to(folder).as_posix() for path in files if path not in used],
        "unmatched": sorted(unmatched),
    }


def main():
    root = Path(__file__).resolve().parent.parent
    database = root / "data" / "materials.json"
    data = json.loads(database.read_text(encoding="utf-8"))
    result = link_epds(data["materials"], root / "EPD")
    database.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Linked {result['materials']} materials to {result['pdfs']} PDFs.")
    for identifier in result["unmatched"]:
        print(f"No matching PDF: {identifier}")
    for filename in result["unused"]:
        print(f"No matching material identifier: {filename}")


if __name__ == "__main__":
    main()
