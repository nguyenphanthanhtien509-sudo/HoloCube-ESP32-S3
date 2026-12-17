param(
  [Parameter(Mandatory = $true)][string]$CJsonInclude,
  [Parameter(Mandatory = $true)][string]$CJsonObject,
  [string]$Compiler = 'g++'
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location $repo
try {
  New-Item -ItemType Directory .pio/host-tests -Force | Out-Null
  $program = '.pio/host-tests/firmware-checks.exe'
  & $Compiler -std=c++17 -I tests/host -I src -I $CJsonInclude tests/host/firmware-checks.cpp src/Library.cpp src/MediaFormat.cpp src/Multipart.cpp $CJsonObject -lz -o $program
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & $program
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $defs = @(
    '-DHOLOCUBE_LCD_HEIGHT=320', '-DHOLOCUBE_LCD_WIDTH=240', '-DHOLOCUBE_LCD_SPI_HZ=40000000',
    '-DHOLOCUBE_LCD_SCLK=12', '-DHOLOCUBE_LCD_MOSI=11', '-DHOLOCUBE_LCD_DC=8',
    '-DHOLOCUBE_LCD_CS=10', '-DHOLOCUBE_LCD_RST=9', '-DHOLOCUBE_LCD_BL=7'
  )
  $playback = '.pio/host-tests/playback-checks.exe'
  & $Compiler -std=c++17 -I tests/host -I src -I $CJsonInclude @defs tests/host/playback-checks.cpp src/Playback.cpp src/Aquarium.cpp src/StatusDisplay.cpp src/TouchStrip.cpp src/Library.cpp src/MediaFormat.cpp $CJsonObject -lz -o $playback
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & $playback
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $integration = '.pio/host-tests/integration-checks.exe'
  & $Compiler -std=c++17 -I tests/host -I src -I $CJsonInclude @defs tests/host/integration-checks.cpp src/Network.cpp src/Playback.cpp src/Aquarium.cpp src/StatusDisplay.cpp src/TouchStrip.cpp src/Library.cpp src/MediaFormat.cpp $CJsonObject -lz -o $integration
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & $integration
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
