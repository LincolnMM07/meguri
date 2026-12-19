"""
OpenStreetMap の地図ファイル（Geofabrik が配っている .osm.pbf）から、めぐりで使う寺社・名所を取り出す。

Overpass（みんなで使うサーバー）に何十回も問い合わせる代わりに、ファイルを1回ダウンロードして手元で探す。
大量に取るときは、こちらを使うように Overpass 自身も勧めている。

取り出す種類は ingest/src/fetch.ts の LAYERS（Overpass の問い合わせ）と同じにすること。
出力の形も Overpass の `out center tags` と同じ：
  node     → {type, id, lat, lon, tags}
  way/rel  → {type, id, center: {lat, lon}, tags}   center は形の上下左右の端の真ん中（Overpass と同じ決め方）

使い方：python -I ingest/scripts/pbf_extract.py <入力 .osm.pbf> <出力 .json>
"""
import json
import sys
import time

import osmium
import osmium.filter

TOURISM = {"attraction", "museum", "viewpoint", "gallery"}


def wanted(tags) -> bool:
    """fetch.ts の LAYERS と同じ条件。どれも wikidata の印があることが前提"""
    if "wikidata" not in tags:
        return False
    if tags.get("amenity") == "place_of_worship":
        return True
    if "historic" in tags:
        return True
    if tags.get("tourism") in TOURISM:
        return True
    if tags.get("leisure") == "garden":
        return True
    # 追加の種類（2026-12-19）
    if tags.get("landuse") == "religious":
        return True
    if "heritage" in tags:
        return True
    if tags.get("man_made") == "bridge":
        return True
    # 公園の印だけのもの（兼六園・後楽園など）。普通の公園も多いので、入れるかどうかは load.ts で
    # 「Wikidata に文化財の指定（P1435）があるか」で決める
    if tags.get("leisure") == "park":
        return True
    return False


def main(src: str, out: str) -> None:
    t0 = time.time()
    found = []  # [type, id, tags, payload]
    way_refs: dict[int, list[int]] = {}
    rel_members: dict[int, tuple[list[int], list[int]]] = {}

    # 1回目：wikidata の印があるものだけを見て、条件に合うものを集める
    for o in osmium.FileProcessor(src).with_filter(osmium.filter.KeyFilter("wikidata")):
        tags = {t.k: t.v for t in o.tags}
        if not wanted(tags):
            continue
        if o.is_node():
            if o.location.valid():
                found.append(["node", o.id, tags, (o.location.lat, o.location.lon)])
        elif o.is_way():
            way_refs[o.id] = [n.ref for n in o.nodes]
            found.append(["way", o.id, tags, None])
        elif o.is_relation():
            ws = [m.ref for m in o.members if m.type == "w"]
            ns = [m.ref for m in o.members if m.type == "n"]
            rel_members[o.id] = (ws, ns)
            found.append(["relation", o.id, tags, None])
    print(f"1回目：{len(found)} 件（点 {sum(f[0] == 'node' for f in found)}、線・面 {len(way_refs)}、まとまり {len(rel_members)}）"
          f"  {time.time() - t0:.0f} 秒", flush=True)

    # 2回目：まとまり（relation）に入っている線（way）の点の番号を集める
    member_ways = {w for ws, _ in rel_members.values() for w in ws} - set(way_refs)
    member_way_refs: dict[int, list[int]] = {}
    if member_ways:
        for o in osmium.FileProcessor(src, osmium.osm.WAY).with_filter(osmium.filter.IdFilter(member_ways)):
            member_way_refs[o.id] = [n.ref for n in o.nodes]
    print(f"2回目：まとまりの線 {len(member_way_refs)} / {len(member_ways)}  {time.time() - t0:.0f} 秒", flush=True)

    # 3回目：必要な点の位置を集める
    need = set()
    for refs in way_refs.values():
        need.update(refs)
    for refs in member_way_refs.values():
        need.update(refs)
    for _, ns in rel_members.values():
        need.update(ns)
    loc: dict[int, tuple[float, float]] = {}
    for o in osmium.FileProcessor(src, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(need)):
        if o.location.valid():
            loc[o.id] = (o.location.lat, o.location.lon)
    print(f"3回目：点の位置 {len(loc)} / {len(need)}  {time.time() - t0:.0f} 秒", flush=True)

    def center(node_ids):
        pts = [loc[n] for n in node_ids if n in loc]
        if not pts:
            return None
        lats = [p[0] for p in pts]
        lons = [p[1] for p in pts]
        return {"lat": round((min(lats) + max(lats)) / 2, 7), "lon": round((min(lons) + max(lons)) / 2, 7)}

    elements = []
    missing = 0
    for typ, oid, tags, payload in found:
        if typ == "node":
            elements.append({"type": "node", "id": oid, "lat": round(payload[0], 7), "lon": round(payload[1], 7), "tags": tags})
            continue
        if typ == "way":
            c = center(way_refs[oid])
        else:
            ws, ns = rel_members[oid]
            ids = list(ns)
            for w in ws:
                ids.extend(way_refs.get(w) or member_way_refs.get(w) or [])
            c = center(ids)
        if c is None:
            missing += 1
            continue
        elements.append({"type": typ, "id": oid, "center": c, "tags": tags})

    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source": src.replace("\\", "/").split("/")[-1], "elements": elements}, f, ensure_ascii=False)
    print(f"完了：{len(elements)} 件を書き出しました（位置が分からず除いたもの {missing} 件）  {time.time() - t0:.0f} 秒")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
