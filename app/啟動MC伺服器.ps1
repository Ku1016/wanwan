


. "$PSScriptRoot\scripts\win\common.ps1"

if (Test-Port 25565) { Write-Host '✅ Minecraft 伺服器已經開著了'; Wait-Close 0 }
if (-not (Get-Command java -ErrorAction SilentlyContinue)) { Write-Host '❌ 找不到 java：伺服器要 Java 21 以上'; Wait-Close 1 }
$server = Join-Path $ROOT 'server'
if (-not (Test-Path (Join-Path $server 'paper.jar'))) { Write-Host '❌ 找不到 server\paper.jar'; Wait-Close 1 }
$console = Join-Path $server 'console.in'
if (-not (Test-Path $console)) { New-Item -ItemType File $console | Out-Null }

$Host.UI.RawUI.WindowTitle = 'Minecraft 伺服器'
$psi = New-Object Diagnostics.ProcessStartInfo 'java'
$psi.Arguments = '-Xmx2G -jar paper.jar nogui'
$psi.WorkingDirectory = $server
$psi.RedirectStandardInput = $true
$psi.UseShellExecute = $false
$p = [Diagnostics.Process]::Start($psi)
# 從 console.in 的結尾開始讀：之後寫進去的每一行都當成指令送給伺服器（以前留在檔裡的不重送）
$fs = [IO.File]::Open($console, 'Open', 'Read', 'ReadWrite')
$fs.Seek(0, 'End') | Out-Null
$reader = New-Object IO.StreamReader($fs, [Text.UTF8Encoding]::new($false))
try {
  while (-not $p.HasExited) {
    $line = $reader.ReadLine()
    if ($null -ne $line) { $p.StandardInput.WriteLine($line) } else { Start-Sleep -Milliseconds 300 }
  }
} finally { $reader.Dispose() }
Write-Host 'Minecraft 伺服器關了。'
Wait-Close 0
