"""
沖縄県の名所どうしの「道に沿った歩く距離・時間」を、手元の OSRM（歩く設定）で計算し、
今の「直線 × 1.3・時速 4km」の目安と比べる試し。本番には何も入れない（ingest/cache に書くだけ）。

使い方（OSRM を localhost:5000 で動かしてから）：
  python -I ingest/scripts/osrm_pilot.py ingest/cache/pbf/japan-261217.places.json ingest/cache/boundary_okinawa.json ingest/cache/osrm/okinawa_pilot.json

出力：道のりの組（sec＝道に沿った時間、m＝道に沿った距離、straight＝直線）と、比べた結果の要約。
"""
import json
import math
import sys
import urllib.request

OSRM = "http://localhost:5000"
RADIUS_M = 6000  # ルートの「近くの名所」と同じ 6km
MAX_NEAR = 60  # 1か所につき近い順に最大60か所
WALK_KMH = 4.0  # 今の目安の速さ（route-calc.ts の normal と同じ）


def haversine(a, b):
    R = 6371000.0
    p = math.pi / 180
    dlat = (b[1] - a[1]) * p
    dlon = (b[0] - a[0]) * p
    h = math.sin(dlat / 2) ** 2 + math.cos(a[1] * p) * math.cos(b[1] * p) * math.sin(dlon / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def inside(pt, polys):
    """MultiPolygon の中に入っているか（レイキャスト）"""
    x, y = pt
    for poly in polys:
        ring = poly[0]
        c = False
        j = len(ring) - 1
        for i in range(len(ring)):
            xi, yi = ring[i]
            xj, yj = ring[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                c = not c
            j = i
        if c:
            return True
    return False


def osrm_table(src, dsts):
    coords = [src] + dsts
    path = ";".join(f"{x:.6f},{y:.6f}" for x, y in coords)
    dest = ";".join(str(i) for i in range(1, len(coords)))
    url = f"{OSRM}/table/v1/foot/{path}?sources=0&destinations={dest}&annotations=duration,distance"
    with urllib.request.urlopen(url, timeout=60) as r:
        data = json.load(r)
    if data.get("code") != "Ok":
        raise RuntimeError(data.get("message", "OSRM error"))
    return data["durations"][0], data["distances"][0]


def main():
    places_path, out_path = sys.argv[1], sys.argv[2]
    elements = json.load(open(places_path, encoding="utf-8"))["elements"]

    spots = []
    for e in elements:
        lat = e.get("lat") or (e.get("center") or {}).get("lat")
        lon = e.get("lon") or (e.get("center") or {}).get("lon")
        if lat is None or lon is None:
            continue
        spots.append({"id": f"{e['type']}{e['id']}", "name": e.get("tags", {}).get("name", ""), "p": (lon, lat)})
    print(f"全国の名所：{len(spots)}か所")

    # 格子（0.1度ごと）に分けて、近くだけを見る
    grid = {}
    for j, t in enumerate(spots):
        grid.setdefault((math.floor(t["p"][0] * 10), math.floor(t["p"][1] * 10)), []).append(j)

    pairs = []
    for i, s in enumerate(spots):
        gx, gy = math.floor(s["p"][0] * 10), math.floor(s["p"][1] * 10)
        near = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get((gx + dx, gy + dy), []):
                    if j == i:
                        continue
                    d = haversine(s["p"], spots[j]["p"])
                    if d <= RADIUS_M:
                        near.append((d, j))
        near.sort()
        near = near[:MAX_NEAR]
        if not near:
            continue
        dsts = [spots[j]["p"] for _, j in near]
        durs, dists = osrm_table(s["p"], dsts)
        for k, (d, j) in enumerate(near):
            if durs[k] is None or dists[k] is None:
                continue  # 道がつながっていない組は外す
            pairs.append({"from": s["id"], "to": spots[j]["id"], "sec": round(durs[k]), "m": round(dists[k]), "straight": round(d)})
        if (i + 1) % 500 == 0:
            print(f"  {i + 1}/{len(spots)} 完了（組 {len(pairs)}）", flush=True)

    json.dump({"pairs": pairs}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"道のりの組：{len(pairs)}組 → {out_path}")

    # 今の目安（直線×1.3・時速4km）と比べる
    ratios = []
    under20 = 0
    for p in pairs:
        est_sec = p["straight"] * 1.3 / (WALK_KMH * 1000 / 3600)
        if p["sec"] > 0:
            ratios.append(p["sec"] / est_sec)
            if p["sec"] > est_sec * 1.2:
                under20 += 1
    ratios.sort()
    if ratios:
        med = ratios[len(ratios) // 2]
        p90 = ratios[int(len(ratios) * 0.9)]
        print(f"道に沿った時間 ÷ 今の目安：中央値 {med:.2f} 倍、90%の組は {p90:.2f} 倍まで")
        print(f"今の目安より20%以上長い組：{under20}組（{under20 * 100 / len(ratios):.1f}%）")


if __name__ == "__main__":
    main()
