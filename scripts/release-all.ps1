param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^\d+\.\d+\.\d+$')]
  [string]$Version
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

Write-Host "==> Actualizando versión a $Version..." -ForegroundColor Yellow

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# package.json
$pkgPath = Join-Path $repoRoot "package.json"
$pkg = Get-Content $pkgPath -Raw
$pkg = [regex]::Replace($pkg, '("version"\s*:\s*")\d+\.\d+\.\d+(")', "`${1}$Version`${2}", 1)
[System.IO.File]::WriteAllText($pkgPath, $pkg, $utf8NoBom)

# src-tauri/Cargo.toml
$cargoPath = Join-Path $repoRoot "src-tauri\Cargo.toml"
$cargo = Get-Content $cargoPath -Raw
$cargo = [regex]::Replace($cargo, '(?m)^(version\s*=\s*")\d+\.\d+\.\d+(")', "`${1}$Version`${2}", 1)
[System.IO.File]::WriteAllText($cargoPath, $cargo, $utf8NoBom)

# src-tauri/tauri.conf.json
$confPath = Join-Path $repoRoot "src-tauri\tauri.conf.json"
$conf = Get-Content $confPath -Raw
$conf = [regex]::Replace($conf, '("version"\s*:\s*")\d+\.\d+\.\d+(")', "`${1}$Version`${2}", 1)
[System.IO.File]::WriteAllText($confPath, $conf, $utf8NoBom)

# Incrementar versionCode en tauri.properties si existe
$tauriPropsPath = Join-Path $repoRoot "src-tauri\gen\android\app\tauri.properties"
if (Test-Path $tauriPropsPath) {
  $props = Get-Content $tauriPropsPath -Raw
  if ($props -match 'tauri\.android\.versionCode=(\d+)') {
    $nextCode = ([int]$Matches[1]) + 1
    $props = [regex]::Replace($props, 'tauri\.android\.versionCode=\d+', "tauri.android.versionCode=$nextCode")
  }
  $props = [regex]::Replace($props, 'tauri\.android\.versionName=[^\r\n]+', "tauri.android.versionName=$Version")
  [System.IO.File]::WriteAllText($tauriPropsPath, $props, $utf8NoBom)
  Write-Host "    tauri.properties actualizado (versionCode=$nextCode, versionName=$Version)"
}

Write-Host "==> Compilando Helio.exe portátil para Windows..." -ForegroundColor Yellow
npx.cmd tauri build --no-bundle
if ($LASTEXITCODE -ne 0) { throw "Error compilando Helio.exe para Windows." }

$winDir = Join-Path $repoRoot "Reproductor-windows"
$winExe = Join-Path $winDir "Helio.exe"
New-Item -ItemType Directory -Force -Path $winDir | Out-Null
Copy-Item -Force (Join-Path $repoRoot "src-tauri\target\release\reproductor.exe") $winExe
$winSizeMb = [math]::Round((Get-Item $winExe).Length / 1MB, 2)
Write-Host "    Listo: $winExe ($winSizeMb MB)" -ForegroundColor Green

Write-Host "==> Compilando Helio.apk release firmado (aarch64)..." -ForegroundColor Yellow
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:LOCALAPPDATA\Android\Sdk\ndk\27.2.12479018"
npx.cmd tauri android build --apk --target aarch64
if ($LASTEXITCODE -ne 0) { throw "Error compilando Helio.apk para Android." }

$apkDir = Join-Path $repoRoot "Reproductor-android"
$dstApk = Join-Path $apkDir "Helio.apk"
New-Item -ItemType Directory -Force -Path $apkDir | Out-Null
Copy-Item -Force (Join-Path $repoRoot "src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk") $dstApk

$apksigner = Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\build-tools\*\apksigner.bat" | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if ($apksigner) {
  & $apksigner verify --verbose $dstApk
  if ($LASTEXITCODE -ne 0) { throw "La verificación de firma falló." }
}
$apkSizeMb = [math]::Round((Get-Item $dstApk).Length / 1MB, 2)
Write-Host "    Listo: $dstApk ($apkSizeMb MB)" -ForegroundColor Green

Write-Host ""
Write-Host "Siguientes pasos para publicar v$Version en GitHub Releases:" -ForegroundColor Cyan
Write-Host "  git add -A"
Write-Host "  git commit -m `"Helio v$Version`""
Write-Host "  git tag v$Version"
Write-Host "  git push && git push --tags"
Write-Host "  gh release create v$Version `"$dstApk#Helio.apk`" `"$winExe#Helio.exe`" -R eugeniocvz222-sketch/helio --title `"Helio v$Version`" --notes `"Novedades de v$Version`""
