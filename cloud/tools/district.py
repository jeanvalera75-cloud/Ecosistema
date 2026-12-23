"""Render the existing OSM snapshot locally on both platforms, without a tile API key."""
import json
from math import atan2, degrees
from pathlib import Path
from shutil import copyfile

from shapely.geometry import shape, mapping
from shapely.ops import polygonize

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web/map"
ANDROID = ROOT.parent / "android/app/src/main/assets"
features = []


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def feature(geometry, **properties):
    features.append(dict(type="Feature", geometry=geometry, properties=properties))


boundary = load("data/raw/VillaElSalvador.boundary.geojson")["features"][0]
feature(boundary["geometry"], kind="district")
roads = load("data/raw/VillaElSalvador.roads.geojson")["features"]
lines = []
for road in roads:
    props = road["properties"]
    highway = props.get("highway", "").removesuffix("_link")
    rank = {"primary": 3, "motorway": 3, "secondary": 2, "tertiary": 1}.get(highway, 0)
    name = props.get("name", "").replace("Avenida ", "Av. ").replace("Jirón ", "Jr. ")
    feature(road["geometry"], kind="road", name=name, rank=rank)
    lines.append(shape(road["geometry"]))
for block in polygonize(lines):
    if 0.00000015 < block.area < 0.000008:
        feature(mapping(block), kind="block")
for name, lat, lon, _, kind, aliases in load("web/vesmove_establecimientos.json"):
    if kind not in ("hospital", "park", "facility", "university", "school", "market", "mall"):
        continue
    primary = name.startswith(("Estación ", "Hospital ", "Universidad ", "Parque Zonal ", "Municipalidad "))
    name = name.replace("Universidad Nacional Tecnológica de Lima Sur", "UNTELS").replace("Institución Educativa ", "I.E. ")
    if len(name) > 44 and not primary:
        continue
    feature(dict(type="Point", coordinates=[lon, lat]), kind="poi", name=name, category=kind,
            rank=0 if primary else 1 if kind == "park" else 2)

data = dict(type="FeatureCollection", features=features)
(OUT / "district.geojson").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
if ANDROID.exists():
    dest = ANDROID / "map"
    dest.mkdir(exist_ok=True)
    copyfile(OUT / "district.geojson", dest / "district.geojson")
    style = load("web/map/style.json")
    del style["glyphs"]
    style["layers"] = [layer for layer in style["layers"] if layer["type"] != "symbol"]
    for key, color, width, alpha in [("glow", "#27d9df", 13, 0.2), ("highlight", "#45e5db", 3, 0.95)]:
        style["layers"].append({
            "id":key, "type":"line", "source":"ves",
            "filter":["==", "name", "Av. Mariano Pastor Sevilla"],
            "layout":{"line-join":"round", "line-cap":"round", "visibility":"none"},
            "paint":{"line-color":color, "line-width":width, "line-opacity":alpha}
        })
    (dest / "style.json").write_text(json.dumps(style, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Coordinates and tangent of road labels for the Android Canvas overlay.
    # Geographic scale is local to Villa El Salvador at 12 degrees south.
    labels = []
    for item in features:
        props = item["properties"]
        name = props.get("name", "")
        if not name:
            continue
        rank = props["rank"]
        if props["kind"] == "poi":
            lon, lat = item["geometry"]["coordinates"]
            labels.append([(12, 14.5, 15.5)[rank], lat, lon, 0, props["category"], name])
        elif props["kind"] == "road":
            line = shape(item["geometry"])
            if line.length < 0.00035:
                continue
            count = max(1, round(line.length / 0.008))
            for i in range(count):
                mid = (i + 0.5) / count
                pos = line.interpolate(mid, normalized=True)
                start = line.interpolate(mid - 0.25 / count, normalized=True)
                end = line.interpolate(mid + 0.25 / count, normalized=True)
                angle = degrees(atan2(start.y - end.y, (end.x - start.x) * 0.978))
                labels.append([(15, 13.5, 12, 11)[rank], round(pos.y, 7), round(pos.x, 7),
                               round(angle, 1), "avenue" if rank else "street", name])
    labels.sort(key=lambda row: row[0])
    (dest / "labels.json").write_text(json.dumps(labels, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
