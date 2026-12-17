param(
  [string]$PlatformIO = 'pio',
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $repo
try {
  $revision = git rev-parse HEAD
  if ($LASTEXITCODE -ne 0) { throw 'Could not identify the source commit.' }
  $changes = git status --porcelain
  if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Build a release from a clean commit.' }

  $environment = 'esp32-s3-n4r2'
  & $PlatformIO run -e $environment
  if ($LASTEXITCODE -ne 0) { throw 'N4R2 firmware build failed.' }
  & $PlatformIO run -e $environment -t buildfs
  if ($LASTEXITCODE -ne 0) { throw 'N4R2 Web LittleFS build failed.' }

  $changes = git status --porcelain
  if ($LASTEXITCODE -ne 0 -or $changes -or (git rev-parse HEAD) -ne $revision) {
    throw 'Source changed during the build. Rebuild from a clean commit.'
  }

  $build = Join-Path $repo ".pio/build/$environment"
  $app = Get-Item -LiteralPath (Join-Path $build 'firmware.bin')
  $web = Get-Item -LiteralPath (Join-Path $build 'littlefs.bin')
  if ($app.Length -le 0 -or $app.Length -gt 0x180000 -or $web.Length -ne 0x40000) {
    throw 'Release artifacts do not fit the N4R2 partition layout.'
  }

  if (-not $OutputRoot) { $OutputRoot = Join-Path $repo '.pio/releases' }
  New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
  $name = 'n4r2-{0}-{1}' -f $revision.Substring(0, 7), (Get-Date -Format 'yyyyMMdd-HHmmss')
  $bundle = (New-Item -ItemType Directory -Path (Join-Path $OutputRoot $name)).FullName
  $targets = [ordered]@{
    'firmware.bin' = '0x10000'
    'littlefs.bin' = '0x3C0000'
    'firmware.elf' = $null
    'partitions.bin' = $null
  }
  $files = foreach ($filename in $targets.Keys) {
    $source = Join-Path $build $filename
    Copy-Item -LiteralPath $source -Destination $bundle
    $file = Get-Item -LiteralPath (Join-Path $bundle $filename)
    [ordered]@{
      file = $filename
      bytes = $file.Length
      sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
      flashOffset = $targets[$filename]
    }
  }
  [ordered]@{ commit = $revision; environment = $environment; files = @($files) } |
    ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $bundle 'manifest.json') -Encoding Ascii
  Write-Output "Release bundle: $bundle"
} finally {
  Pop-Location
}
