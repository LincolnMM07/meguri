"""
OpenStreetMap の地図ファイル（Geofabrik の .osm.pbf）から、駅とバス停を取り出す。
作品の舞台をめぐるルートで「近くの駅・バス停から歩く」を選べるようにするため。

手元のファイルを1回読むだけなので、Overpass などのみんなのサーバーには問い合わせない。

取り出すもの（名前があるものだけ。点＝node だけを使う。日本の駅・バス停は、ほとんどが点で描かれている）：
  駅    ：railway=station / halt / tram_stop、または public_transport=station で電車の印（train=yes など）があるもの
  バス停：highway=bus_stop、amenity=bus_station、または public_transport=platform / station かつ bus=yes
同じ名前のバス停が 80m 以内にあるとき（道の両側の乗り場）は、1つにまとめる（位置は真ん中）。

出力：{"source": ファイル名, "stops": [[種類 "station"|"bus", 名前, 英語名 or null, 緯度, 経度], ...]}
使い方：python -I ingest/scripts/pbf_stops.py <入力 .osm.pbf> <出力 .json>
"""
import json
import math
import sys
import time
from os.path import basename

import osmium
import osmium.filter

STATION = {"station", "halt", "tram_stop"}
MERGE_M = 80


RAIL_MODES = ("train", "subway", "light_rail", "tram", "monorail")


def kind_of(tags: dict) -> str | None:
    # 貨物駅は除く
    if tags.get("usage") == "freight":
        return None
    # public_transport=station だけでは、バスターミナルの乗り場（「長浜駅1番乗り場」など）もあるので、電車の印があるものだけを駅にする
    if tags.get("railway") in STATION or (tags.get("public_transport") == "station" and any(tags.get(m) == "yes" for m in RAIL_MODES)):
        return "station"
    if tags.get("highway") == "bus_stop" or (tags.get("public_transport") in ("platform", "station") and tags.get("bus") == "yes") or tags.get("amenity") == "bus_station":
        return "bus"
    return None


def meters(a, b) -> float:
    rad = math.pi / 180
    x = (b[1] - a[1]) * rad * math.cos((a[0] + b[0]) / 2 * rad)
    y = (b[0] - a[0]) * rad
    return math.hypot(x, y) * 6371000


def main(src: str, out: str) -> None:
    t0 = time.time()
    found: list[tuple[str, str, str | None, float, float]] = []
    flt = osmium.filter.KeyFilter("railway", "highway", "public_transport", "amenity")
    for o in osmium.FileProcessor(src, osmium.osm.NODE).with_filter(flt):
        tags = {t.k: t.v for t in o.tags}
        k = kind_of(tags)
        name = tags.get("name")
        if not k or not name or not o.location.valid():
            continue
        found.append((k, name.strip(), tags.get("name:en"), o.location.lat, o.location.lon))
    print(f"見つけた：駅 {sum(f[0] == 'station' for f in found)}、バス停 {sum(f[0] == 'bus' for f in found)}  {time.time() - t0:.0f} 秒", flush=True)

    # 同じ種類・同じ名前で近いもの（道の両側のバス停、同じ駅の点がいくつもあるとき）を1つにまとめる
    groups: dict[tuple[str, str], list[list]] = {}
    for k, name, en, lat, lon in found:
        lst = groups.setdefault((k, name), [])
        for g in lst:
            if meters((g[2], g[3]), (lat, lon)) <= MERGE_M:
                n = g[4]
                g[2] = (g[2] * n + lat) / (n + 1)
                g[3] = (g[3] * n + lon) / (n + 1)
                g[4] = n + 1
                g[1] = g[1] or en
                break
        else:
            lst.append([name, en, lat, lon, 1])
    stops = [[k, g[0], g[1], round(g[2], 6), round(g[3], 6)] for (k, _), lst in groups.items() for g in lst]
    print(f"まとめたあと：駅 {sum(s[0] == 'station' for s in stops)}、バス停 {sum(s[0] == 'bus' for s in stops)}", flush=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source": basename(src), "stops": stops}, f, ensure_ascii=False)
    print(f"書き出した：{out}  {time.time() - t0:.0f} 秒", flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("使い方：python -I ingest/scripts/pbf_stops.py <入力 .osm.pbf> <出力 .json>")
    main(sys.argv[1], sys.argv[2])
