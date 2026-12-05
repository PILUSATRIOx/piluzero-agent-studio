# Extracts the shell icon of the built executables (what Explorer, Taskbar and shortcuts show)
# into PNGs so they can be compared with the official PILUZERO logo.
param([string]$OutDir = "$PSScriptRoot\artifacts")
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force $OutDir | Out-Null
$root = Split-Path $PSScriptRoot -Parent
$targets = @{
  'exe-PILUZERO'  = "$root\dist\win-unpacked\PILUZERO.exe"
  'exe-Setup'     = "$root\dist\PILUZERO-Setup-1.0.0.exe"
}
foreach ($k in $targets.Keys) {
  $p = $targets[$k]
  if (-not (Test-Path $p)) { Write-Output "$k MISSING $p"; continue }
  $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
  $bmp = $ico.ToBitmap()
  $bmp.Save("$OutDir\icon-$k.png", [System.Drawing.Imaging.ImageFormat]::Png)
  # sample: centre should be the cream dial, the ring dark ink; default Electron icon is blue/teal
  $c = $bmp.GetPixel([int]($bmp.Width/2), [int]($bmp.Height*0.80))
  $ring = $bmp.GetPixel([int]($bmp.Width/2), [int]($bmp.Height*0.10))
  Write-Output ("{0}: {1}x{2} dial=({3},{4},{5}) ring=({6},{7},{8})" -f $k, $bmp.Width, $bmp.Height, $c.R, $c.G, $c.B, $ring.R, $ring.G, $ring.B)
}
