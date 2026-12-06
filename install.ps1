# PILUSZERO - pemasang cepat untuk Windows (PowerShell 5.1+):
#
#   irm https://raw.githubusercontent.com/PILUSATRIOx/piluzero-agent-studio/main/install.ps1 | iex
#
# Mengunduh installer rilis terbaru dari GitHub Releases, mencocokkan ukuran + sha512 dengan latest.yml
# (feed yang sama dengan auto-update aplikasi), lalu menjalankannya. File yang tidak cocok dihapus dan tidak
# dijalankan. $env:PILUZERO_SILENT = '1' memasang tanpa jendela; $env:PILUZERO_FORCE = '1' memasang ulang.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest jauh lebih cepat tanpa progress bar (PS 5.1)
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = 'PILUSATRIOx/piluzero-agent-studio'
  $guid = 'c1561938-bf5f-5b97-9b8d-9a193d51a771'
  $feed = if ($env:PILUZERO_RELEASES_URL) { $env:PILUZERO_RELEASES_URL.TrimEnd('/') } else { "https://github.com/$repo/releases/latest/download" }

  # Scope 'user' = HKCU (%LOCALAPPDATA%\Programs), 'machine' = HKLM (Program Files). Registry entries whose folder
  # no longer holds PILUZERO.exe are leftovers and are ignored.
  function Get-Installed {
    foreach ($h in @(@('HKCU:', 'user'), @('HKLM:', 'machine'))) {
      $hive = $h[0]
      $loc = (Get-ItemProperty -Path "$hive\Software\$guid" -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation
      if ($loc -and (Test-Path (Join-Path $loc 'PILUZERO.exe'))) {
        $ver = (Get-ItemProperty -Path "$hive\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid" -Name DisplayVersion -ErrorAction SilentlyContinue).DisplayVersion
        return [pscustomobject]@{ Dir = $loc; Version = $ver; Scope = $h[1] }
      }
    }
    return $null
  }

  Write-Host 'PILUSZERO: memeriksa rilis terbaru di GitHub ...'
  $raw = (Invoke-WebRequest -UseBasicParsing -Uri "$feed/latest.yml").Content
  if ($raw -is [byte[]]) { $raw = [Text.Encoding]::UTF8.GetString($raw) }
  $version = [regex]::Match($raw, "(?m)^version:\s*['""]?([0-9][^'""\s]*)").Groups[1].Value
  $file = [regex]::Match($raw, '(?m)^path:\s*(.+)$').Groups[1].Value.Trim().Trim("'").Trim('"')
  $sha512 = [regex]::Match($raw, '(?m)^sha512:\s*(\S+)').Groups[1].Value
  $size = [int64]([regex]::Match($raw, '(?m)^\s+size:\s*(\d+)').Groups[1].Value)
  if (-not $version -or $file -notmatch '^[\w.-]+\.exe$' -or -not $sha512 -or -not $size) { throw 'latest.yml tidak lengkap.' }

  $have = Get-Installed
  if ($have -and $have.Version -and ([version]$have.Version -ge [version]$version) -and $env:PILUZERO_FORCE -ne '1') {
    Write-Host "PILUSZERO $($have.Version) sudah versi terbaru (terpasang di $($have.Dir))."
    return
  }
  if ($have) { Write-Host "PILUSZERO: memperbarui $($have.Version) -> $version" } else { Write-Host "PILUSZERO: memasang versi $version" }

  $dir = Join-Path $env:TEMP 'piluzero-install'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $dest = Join-Path $dir $file
  $url = if ($env:PILUZERO_RELEASES_URL) { "$feed/$file" } else { "https://github.com/$repo/releases/download/v$version/$file" }
  Write-Host "  mengunduh $file ($([math]::Round($size / 1MB, 1)) MB) ..."
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $dest

  $hex = (Get-FileHash -Algorithm SHA512 -Path $dest).Hash
  $bytes = New-Object byte[] ($hex.Length / 2)
  for ($i = 0; $i -lt $bytes.Length; $i++) { $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
  $got = [Convert]::ToBase64String($bytes)
  $len = (Get-Item $dest).Length
  if ($len -ne $size -or $got -ne $sha512) {
    Remove-Item -Force $dest
    throw "File unduhan tidak cocok dengan latest.yml (ukuran $len/$size) - dibatalkan, tidak dijalankan."
  }
  Write-Host "  terverifikasi: ukuran $size byte + sha512 cocok dengan latest.yml"

  # The scope is passed explicitly in silent mode: left to itself, the NSIS installer turns a silent upgrade into an
  # all-users install (with a UAC prompt) whenever HKLM still holds an old InstallLocation.
  $silent = $env:PILUZERO_SILENT -eq '1'
  $machine = $have -and $have.Scope -eq 'machine'
  if (-not $silent) { Write-Host '  membuka jendela pemasang PILUSZERO ...' }
  elseif ($machine) { Write-Host '  memasang tanpa jendela untuk semua pengguna (Windows akan meminta izin admin) ...' }
  else { Write-Host '  memasang tanpa jendela (hanya untuk pengguna ini) ...' }
  $scopeArg = if ($machine) { '/allusers' } else { '/currentuser' }
  $p = if ($silent) { Start-Process -FilePath $dest -ArgumentList '/S', $scopeArg -Wait -PassThru } else { Start-Process -FilePath $dest -Wait -PassThru }
  Remove-Item -Force $dest -ErrorAction SilentlyContinue

  $now = Get-Installed
  if ($p.ExitCode -ne 0 -or -not $now -or ($now.Version -and $now.Version -ne $version)) {
    throw "Pemasangan tidak selesai (kode keluar $($p.ExitCode))."
  }
  Write-Host "PILUSZERO $version terpasang di $($now.Dir)"
  Write-Host "  CLI: & `"$($now.Dir)\resources\core\piluzero.cmd`" doctor"
}
