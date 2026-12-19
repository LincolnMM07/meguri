# QGIS で名所を調べる手順を、まとめて流す（書き出し → 調べる → 地図の画像）。
# 使い方：powershell -ExecutionPolicy Bypass -File qgis\run.ps1
$ErrorActionPreference = "Stop"
$qgis = Get-ChildItem "C:\Program Files" -Directory -Filter "QGIS 3.44*" | Select-Object -First 1
if (-not $qgis) { throw "QGIS 3.44 が見つかりません" }
& (Join-Path $PSScriptRoot "export.ps1")
# ふだん使っている Python の設定が QGIS の Python とぶつからないように外す
$env:PYTHONHOME = $null; $env:PYTHONPATH = $null
$env:PYTHONIOENCODING = "utf-8"; $env:PYTHONUNBUFFERED = "1"
# 画面を出さずに動かす。そのときも日本語の字体が使えるように、字体の場所を教える
$env:QT_QPA_PLATFORM = "offscreen"; $env:QT_QPA_FONTDIR = "C:\Windows\Fonts"
$bat = Join-Path $qgis.FullName "bin\python-qgis-ltr.bat"
cmd /c "`"$bat`" -W ignore `"$(Join-Path $PSScriptRoot 'analyze.py')`""
if ($LASTEXITCODE -ne 0) { throw "QGIS の手順が止まりました（$LASTEXITCODE）" }
