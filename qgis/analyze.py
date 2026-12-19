"""
めぐりの名所データを QGIS で調べる。

QGIS の Python（PyQGIS）で動かす。QGIS 3.44 を入れたあと、次のように流す：
    "C:\\Program Files\\QGIS 3.44.15\\bin\\python-qgis-ltr.bat" qgis\\analyze.py
（先に qgis\\export.ps1 で、倉庫の名所を places.gpkg に書き出しておく）

やること
1. 名所の集まり方：日本を六角形のマス（一辺 10km）に分け、マスごとの名所の数を数えて色で塗った地図を作る
2. 点検①：同じ名前の名所が 30m 以内に2つないか（重なり）
3. 点検②：陸から 1km より離れた名所がないか（海の上など、位置の間違い）
できたもの：qgis/out/ に地図の画像・数の表・点検の結果、qgis/meguri.qgz（QGIS で開ける作業ファイル）
"""
import csv
import os
import sys

from qgis.core import (
    QgsApplication, QgsProject, QgsVectorLayer, QgsCoordinateReferenceSystem,
    QgsGraduatedSymbolRenderer, QgsClassificationJenks, QgsGradientColorRamp,
    QgsLayoutExporter, QgsPrintLayout, QgsLayoutItemMap, QgsLayoutItemLabel,
    QgsLayoutItemLegend, QgsLayoutPoint, QgsLayoutSize, QgsUnitTypes,
    QgsRectangle, QgsFillSymbol, QgsMarkerSymbol, QgsLayoutItemScaleBar,
    QgsLegendStyle, QgsSingleSymbolRenderer, QgsRendererRange,
)
from qgis.PyQt.QtGui import QColor, QFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)

qgs = QgsApplication([], False)
qgs.initQgis()
sys.path.append(os.path.join(QgsApplication.prefixPath(), "python", "plugins"))
import processing  # noqa: E402
from processing.core.Processing import Processing  # noqa: E402
Processing.initialize()

# 面積をゆがめずに数えるため、正積の座標系（EPSG:6933）で計算する
EQ = "EPSG:6933"
places_src = os.path.join(HERE, "places.gpkg")
world = os.path.join(QgsApplication.pkgDataPath(), "resources", "data", "world_map.gpkg")

places = QgsVectorLayer(places_src + "|layername=places", "名所", "ogr")
assert places.isValid(), "places.gpkg がありません。先に export.ps1 を流してください"
land = QgsVectorLayer(world + "|layername=countries", "陸", "ogr")
land.setSubsetString("\"NAME\" = 'Japan'")
assert land.isValid() and land.featureCount() > 0, "QGIS の世界地図から日本が読めません"
print(f"名所 {places.featureCount()} 件を読みました")

run = lambda alg, p: processing.run(alg, p)["OUTPUT"]  # noqa: E731

# ---- 1. 六角形のマスで数える ----
pts_eq = run("native:reprojectlayer", {"INPUT": places, "TARGET_CRS": EQ, "OUTPUT": "memory:"})
ext = pts_eq.extent()


def hex_count(spacing, extent, file, name):
    """六角形のマスを作り、マスごとに名所を数える（名所のないマスは捨てる）"""
    grid = run("native:creategrid", {
        "TYPE": 4, "EXTENT": f"{extent.xMinimum()-20000},{extent.xMaximum()+20000},{extent.yMinimum()-20000},{extent.yMaximum()+20000} [{EQ}]",
        "HSPACING": spacing, "VSPACING": spacing, "CRS": EQ, "OUTPUT": "memory:",
    })
    counted = run("native:countpointsinpolygon", {"POLYGONS": grid, "POINTS": pts_eq, "FIELD": "n", "OUTPUT": "memory:"})
    out = run("native:extractbyexpression", {"INPUT": counted, "EXPRESSION": '"n" > 0', "OUTPUT": os.path.join(OUT, file)})
    return QgsVectorLayer(out, name, "ogr")


hex_layer = hex_count(17320, ext, "hex.gpkg", "名所の数（全国・大きい六角形）")
ns = sorted([f["n"] for f in hex_layer.getFeatures()], reverse=True)
area_km2 = next(hex_layer.getFeatures()).geometry().area() / 1e6
print(f"全国の六角形1つの広さ 約{area_km2:.0f}km²")
print(f"名所のあるマス {len(ns)} 個、いちばん多いマス {ns[0]} か所、半分のマスは {ns[len(ns)//2]} か所以下")

# ---- 2. 点検①：同じ名前が 30m 以内に2つ ----
near = run("native:joinbynearest", {
    "INPUT": pts_eq, "INPUT_2": pts_eq, "FIELDS_TO_COPY": ["id", "name_ja"], "DISCARD_NONMATCHING": True,
    "PREFIX": "b_", "NEIGHBORS": 2, "MAX_DISTANCE": 30, "OUTPUT": "memory:",
})
dups = []
for f in near.getFeatures():
    if f["id"] != f["b_id"] and f["name_ja"] == f["b_name_ja"] and f["id"] < f["b_id"]:
        dups.append((f["name_ja"], f["pref_ja"], f["id"], f["b_id"], round(f["distance"], 1)))
with open(os.path.join(OUT, "check_duplicates.csv"), "w", encoding="utf-8-sig", newline="") as fp:
    w = csv.writer(fp); w.writerow(["名前", "都道府県", "名所1", "名所2", "距離m"]); w.writerows(dups)
print(f"点検①：同じ名前が 30m 以内に2つ … {len(dups)} 組")

# ---- 3. 点検②：陸から 1km より離れた名所 ----
land_eq = run("native:reprojectlayer", {"INPUT": land, "TARGET_CRS": EQ, "OUTPUT": "memory:"})
land_buf = run("native:buffer", {"INPUT": land_eq, "DISTANCE": 1000, "SEGMENTS": 8, "DISSOLVE": True, "OUTPUT": "memory:"})
off = run("native:extractbylocation", {"INPUT": pts_eq, "PREDICATE": [2], "INTERSECT": land_buf, "OUTPUT": "memory:"})  # 2＝重ならない
# 陸からの距離（km）も出す。QGIS 付属の世界地図は粗く、小さな島が入っていないので、近いものは島の上のことが多い
land_geom = next(run("native:dissolve", {"INPUT": land_eq, "OUTPUT": "memory:"}).getFeatures()).geometry()
offs = sorted([(f["name_ja"], f["pref_ja"], f["kind"], f["id"], round(f.geometry().distance(land_geom) / 1000, 1))
               for f in off.getFeatures()], key=lambda x: -x[4])
with open(os.path.join(OUT, "check_offshore.csv"), "w", encoding="utf-8-sig", newline="") as fp:
    w = csv.writer(fp); w.writerow(["名前", "都道府県", "種類", "名所", "陸からの距離km"]); w.writerows(offs)
print(f"点検②：陸から 1km より離れた名所 … {len(offs)} 件")

# ---- 数の表（都道府県ごと） ----
by_pref = {}
for f in places.getFeatures():
    by_pref[f["pref_ja"]] = by_pref.get(f["pref_ja"], 0) + 1
with open(os.path.join(OUT, "count_by_pref.csv"), "w", encoding="utf-8-sig", newline="") as fp:
    w = csv.writer(fp); w.writerow(["都道府県", "名所の数"])
    for k, v in sorted(by_pref.items(), key=lambda kv: -kv[1]):
        w.writerow([k, v])

# ---- 地図の見た目 ----
project = QgsProject.instance()
project.setCrs(QgsCoordinateReferenceSystem(EQ))
land.setRenderer(QgsSingleSymbolRenderer(QgsFillSymbol.createSimple({"color": "#f3efe6", "outline_color": "#b9b2a3", "outline_width": "0.2"})))
# 色の区切りは自分で決める（説明しやすいように、1・2〜4・5〜9…と、ほぼ倍ずつ）
BREAKS = [(1, 1), (2, 4), (5, 9), (10, 19), (20, 49), (50, 99), (100, 100000)]
COLORS = ["#f6d3bd", "#f9c6a8", "#f29a76", "#e06a4f", "#c03f35", "#962a28", "#5e1717"]
def style_hex(layer, breaks):
    rs = []
    for (lo, hi), col in zip(breaks, COLORS):
        sym = QgsFillSymbol.createSimple({"color": col, "outline_color": "255,255,255,120", "outline_width": "0.05"})
        label = f"{lo} か所" if lo == hi else (f"{lo} か所以上" if hi >= 100000 else f"{lo}〜{hi} か所")
        rs.append(QgsRendererRange(lo - 0.5, hi + 0.5, sym, label))
    layer.setRenderer(QgsGraduatedSymbolRenderer("n", rs))


style_hex(hex_layer, BREAKS)
# 関西は小さい六角形（全国の 1/4 の幅）で数える
from qgis.core import QgsCoordinateTransform, QgsPointXY  # noqa: E402
_c = QgsCoordinateTransform(QgsCoordinateReferenceSystem("EPSG:4326"), QgsCoordinateReferenceSystem(EQ), QgsProject.instance()).transform(QgsPointXY(135.6, 34.8))
KANSAI = QgsRectangle(_c.x() - 130000, _c.y() - 150000, _c.x() + 130000, _c.y() + 150000)
hex_small = hex_count(17320 / 4, KANSAI, "hex_kansai.gpkg", "名所の数（関西・小さい六角形）")
small_km2 = next(hex_small.getFeatures()).geometry().area() / 1e6
print(f"関西の六角形1つの広さ 約{small_km2:.1f}km²")
style_hex(hex_small, [(1, 1), (2, 2), (3, 4), (5, 9), (10, 19), (20, 39), (40, 100000)])
places.renderer().setSymbol(QgsMarkerSymbol.createSimple({"name": "circle", "color": "#3a3a3a", "size": "0.35", "outline_style": "no"}))
places.setName("名所（点）")
for lyr in (land, hex_layer, hex_small):
    project.addMapLayer(lyr)
project.write(os.path.join(HERE, "meguri.qgz"))


def export_map(name, extent, title, layer, seg_km, w=210, h=250):
    layout = QgsPrintLayout(project); layout.initializeDefaults()
    page = layout.pageCollection().page(0); page.setPageSize(QgsLayoutSize(w, h, QgsUnitTypes.LayoutMillimeters))
    m = QgsLayoutItemMap(layout); m.setRect(0, 0, w - 10, h - 30)
    m.setLayers([layer, land]); m.setExtent(extent); m.setBackgroundColor(QColor("#d9e8f0"))
    layout.addLayoutItem(m); m.attemptMove(QgsLayoutPoint(5, 22, QgsUnitTypes.LayoutMillimeters))
    m.attemptResize(QgsLayoutSize(w - 10, h - 30, QgsUnitTypes.LayoutMillimeters))
    t = QgsLayoutItemLabel(layout); t.setText(title); t.setFont(QFont("Yu Gothic UI", 16)); t.adjustSizeToText()
    layout.addLayoutItem(t); t.attemptMove(QgsLayoutPoint(6, 6, QgsUnitTypes.LayoutMillimeters))
    lg = QgsLayoutItemLegend(layout); lg.setLinkedMap(m); lg.setTitle("名所の数")
    lg.setAutoUpdateModel(False)
    lg.model().rootGroup().removeLayer(land)
    lg.model().rootGroup().removeLayer(hex_layer if layer is not hex_layer else hex_small)
    lg.setStyleFont(QgsLegendStyle.Title, QFont("Yu Gothic UI", 9)); lg.setStyleFont(QgsLegendStyle.SymbolLabel, QFont("Yu Gothic UI", 8))
    layout.addLayoutItem(lg); lg.attemptMove(QgsLayoutPoint(8, 26, QgsUnitTypes.LayoutMillimeters))
    sb = QgsLayoutItemScaleBar(layout); sb.setStyle("Single Box"); sb.setLinkedMap(m); sb.applyDefaultSize()
    sb.setUnits(QgsUnitTypes.DistanceKilometers); sb.setUnitLabel("km"); sb.setNumberOfSegments(2); sb.setUnitsPerSegment(seg_km)
    layout.addLayoutItem(sb); sb.attemptMove(QgsLayoutPoint(w - 60, h - 20, QgsUnitTypes.LayoutMillimeters))
    src = QgsLayoutItemLabel(layout)
    src.setText("名所：めぐり（OpenStreetMap・Wikidata より）／海岸線：QGIS 付属の世界地図／作成：QGIS 3.44")
    src.setFont(QFont("Yu Gothic UI", 7)); src.adjustSizeToText()
    layout.addLayoutItem(src); src.attemptMove(QgsLayoutPoint(6, h - 7, QgsUnitTypes.LayoutMillimeters))
    ex = QgsLayoutExporter(layout); s = QgsLayoutExporter.ImageExportSettings(); s.dpi = 150
    ex.exportToImage(os.path.join(OUT, name), s)


hx = hex_layer.extent()
export_map("hex_japan.png", QgsRectangle(hx.xMinimum() - 50000, hx.yMinimum() - 50000, hx.xMaximum() + 50000, hx.yMaximum() + 50000),
           f"日本の名所の集まり方（六角形1つ＝約{area_km2:.0f}km²）", hex_layer, 100)
export_map("hex_kansai.png", KANSAI, f"関西の名所の集まり方（六角形1つ＝約{small_km2:.0f}km²）", hex_small, 25)
print("地図の画像を qgis/out/ に書き出しました")
os._exit(0)  # QGIS を閉じる処理で落ちることがあるので、結果を書き終えたらそのまま終わる
