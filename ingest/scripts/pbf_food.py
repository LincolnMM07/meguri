"""
OpenStreetMap の地図ファイル（Geofabrik の .osm.pbf）から、カフェとレストランを取り出す。
ルートの近くのカフェ・レストランを一覧に出し、名所と同じようにルートへ追加できるようにするため。

手元のファイルを1回読むだけなので、ほかの人のサーバーには問い合わせない。
取り出すもの（名前があるものだけ。点＝node だけ。日本のお店は、ほとんどが点で描かれている）：
  cafe       ：amenity=cafe
  restaurant ：amenity=restaurant / fast_food
営業時間や味の評価は入れない（OpenStreetMap にある「何の料理か」だけを付ける）。

出力：{"source": ファイル名, "food": [[種類 "cafe"|"restaurant", 名前, 英語名 or null, 料理 or null, 緯度, 経度], ...]}
使い方：python -I ingest/scripts/pbf_food.py <入力 .osm.pbf> <出力 .json>
"""
import json
import sys
import time
from os.path import basename

import osmium
import osmium.filter

KIND = {"cafe": "cafe", "restaurant": "restaurant", "fast_food": "restaurant"}


def main(src: str, out: str) -> None:
    t0 = time.time()
    food = []
    for o in osmium.FileProcessor(src, osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("amenity")):
        tags = {t.k: t.v for t in o.tags}
        k = KIND.get(tags.get("amenity", ""))
        name = tags.get("name")
        if not k or not name or not o.location.valid():
            continue
        # 閉店の印があるものは除く
        if tags.get("disused") == "yes" or "disused:amenity" in tags:
            continue
        food.append([k, name.strip(), tags.get("name:en"), tags.get("cuisine"), round(o.location.lat, 6), round(o.location.lon, 6)])
    print(f"見つけた：カフェ {sum(f[0] == 'cafe' for f in food)}、レストラン {sum(f[0] == 'restaurant' for f in food)}  {time.time() - t0:.0f} 秒", flush=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source": basename(src), "food": food}, f, ensure_ascii=False)
    print(f"書き出した：{out}", flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("使い方：python -I ingest/scripts/pbf_food.py <入力 .osm.pbf> <出力 .json>")
    main(sys.argv[1], sys.argv[2])
