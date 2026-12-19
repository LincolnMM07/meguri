# 手元の倉庫（Docker の PostGIS）から、地図に出している名所を qgis\places.gpkg に書き出す。
# QGIS に付いている ogr2ogr を使う。
$ErrorActionPreference = "Stop"
$qgis = Get-ChildItem "C:\Program Files" -Directory -Filter "QGIS 3.44*" | Select-Object -First 1
if (-not $qgis) { throw "QGIS 3.44 が見つかりません" }
$out = Join-Path $PSScriptRoot "places.gpkg"
if (Test-Path $out) { Remove-Item $out }
$env:PATH = "$($qgis.FullName)\bin;$env:PATH"
& "$($qgis.FullName)\bin\ogr2ogr.exe" -f GPKG $out `
  "PG:host=localhost port=5432 dbname=meguri user=meguri password=meguri_dev" `
  -sql "SELECT id, name_ja, name_en, kind, pref_ja, popularity, geom::geometry AS geom FROM places WHERE status = 'active'" `
  -nln places -a_srs EPSG:4326
Write-Host "書き出しました：$out"
