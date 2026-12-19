# Tauri の release ビルドから Microsoft Store 提出用の未署名 MSIX を作る。
# Tauri 2 は MSIX を直接出力しないため、Windows SDK の MakeAppx / MakePri を使う。
# Store が再署名するので署名は不要 (証明書も要らない)。
#
# 使い方 (リポジトリ直下、release ビルド後):
#   pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1
# 任意: -ReleaseDir <dir> -OutDir <dir> -Version 2.0.0
# 既定の ReleaseDir は poc/tauri/src-tauri/target/release、OutDir はその下の bundle/msix。
# Version を省略すると Cargo.toml の version を読む (2.0.0 -> 2.0.0.0)。

param(
  [string]$ReleaseDir = "",
  [string]$OutDir = "",
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$tauriDir = (Resolve-Path (Join-Path $scriptDir "..")).Path
$srcTauriDir = Join-Path $tauriDir "src-tauri"
$repoRoot = (Resolve-Path (Join-Path $tauriDir "../..")).Path

if (-not $ReleaseDir) { $ReleaseDir = Join-Path $srcTauriDir "target/release" }
if (-not $OutDir) { $OutDir = Join-Path $ReleaseDir "bundle/msix" }
if (-not (Test-Path $ReleaseDir)) { throw "ReleaseDir not found: $ReleaseDir" }
$ReleaseDir = (Resolve-Path $ReleaseDir).Path

if (-not $Version) {
  $cargo = Get-Content (Join-Path $srcTauriDir "Cargo.toml") -Raw
  $m = [regex]::Match($cargo, '(?m)^version\s*=\s*"([^"]+)"')
  if (-not $m.Success) { throw "Could not read version from Cargo.toml" }
  $Version = $m.Groups[1].Value
}
$Version = $Version.TrimStart("v")
$parts = @($Version.Split(".") | ForEach-Object { [int]$_ })
if ($parts.Count -lt 2 -or $parts.Count -gt 4) { throw "Invalid version: $Version" }
while ($parts.Count -lt 4) { $parts += 0 }
$msixVersion = ($parts -join ".")
if ($parts[0] -lt 1) { throw "MSIX version major must be >= 1: $msixVersion" }

# Windows SDK の makeappx / makepri (x64 の最新版) を探す
$sdkBinRoot = Join-Path ${env:ProgramFiles(x86)} "Windows Kits/10/bin"
if (-not (Test-Path $sdkBinRoot)) { throw "Windows SDK not found: $sdkBinRoot" }
$sdkVersion = Get-ChildItem $sdkBinRoot -Directory |
  Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
  Sort-Object { [version]$_.Name } -Descending |
  Where-Object { Test-Path (Join-Path $_.FullName "x64/makeappx.exe") } |
  Select-Object -First 1
if (-not $sdkVersion) { throw "makeappx.exe not found under $sdkBinRoot" }
$makeappx = Join-Path $sdkVersion.FullName "x64/makeappx.exe"
$makepri = Join-Path $sdkVersion.FullName "x64/makepri.exe"

# パッケージに入れるファイル
$exe = Join-Path $ReleaseDir "taggedviewer.exe"
$directml = Join-Path $ReleaseDir "DirectML.dll"
$notices = Join-Path $ReleaseDir "THIRD_PARTY_NOTICES.md"
foreach ($f in @($exe, $directml, $notices)) {
  if (-not (Test-Path $f)) { throw "Missing build output: $f" }
}
$manifestTemplate = Join-Path $srcTauriDir "windows/msix/AppxManifest.xml"
$iconPng = Join-Path $repoRoot "build/icon.png"
if (-not (Test-Path $iconPng)) { throw "Missing icon: $iconPng" }

$stage = Join-Path $OutDir ("stage-" + [guid]::NewGuid().ToString("N"))
$assets = Join-Path $stage "Assets"
New-Item -ItemType Directory -Force -Path $assets | Out-Null
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

try {
  Copy-Item $exe (Join-Path $stage "taggedviewer.exe")
  Copy-Item $directml (Join-Path $stage "DirectML.dll")
  Copy-Item $notices (Join-Path $stage "THIRD_PARTY_NOTICES.md")

  # マニフェスト
  $manifest = (Get-Content $manifestTemplate -Raw).Replace("__VERSION__", $msixVersion)
  [System.IO.File]::WriteAllText((Join-Path $stage "AppxManifest.xml"), $manifest, (New-Object System.Text.UTF8Encoding($false)))

  # タイル画像を build/icon.png から作る
  Add-Type -AssemblyName System.Drawing
  $source = [System.Drawing.Image]::FromFile($iconPng)
  function New-Logo([int]$w, [int]$h, [string]$name) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $side = [Math]::Min($w, $h)
    $g.DrawImage($source, [int](($w - $side) / 2), [int](($h - $side) / 2), $side, $side)
    $g.Dispose()
    $bmp.Save((Join-Path $assets $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
  }
  try {
    New-Logo 50 50 "StoreLogo.png"
    New-Logo 44 44 "Square44x44Logo.png"
    New-Logo 71 71 "Square71x71Logo.png"
    New-Logo 150 150 "Square150x150Logo.png"
    New-Logo 310 310 "Square310x310Logo.png"
    New-Logo 310 150 "Wide310x150Logo.png"
  } finally {
    $source.Dispose()
  }

  # resources.pri (言語リソース入りパッケージに必要)。設定 XML は makepri に作らせる
  $priConfig = Join-Path $OutDir ("priconfig-" + [guid]::NewGuid().ToString("N") + ".xml")
  & $makepri createconfig /cf $priConfig /dq en-US /o | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "makepri createconfig failed ($LASTEXITCODE)" }
  try {
    & $makepri new /pr $stage /cf $priConfig /of (Join-Path $stage "resources.pri") /in TaggedViewer /o | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "makepri failed ($LASTEXITCODE)" }
  } finally {
    if (Test-Path $priConfig) { Remove-Item $priConfig -Force }
  }

  $outFile = Join-Path $OutDir ("TaggedViewer_" + $msixVersion + "_x64.msix")
  if (Test-Path $outFile) { Remove-Item $outFile -Force }
  & $makeappx pack /d $stage /p $outFile /o | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "makeappx failed ($LASTEXITCODE)" }
  $sizeMb = [Math]::Round((Get-Item $outFile).Length / 1MB, 1)
  Write-Output "MSIX: $outFile ($msixVersion, ${sizeMb} MB)"
} finally {
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
}
