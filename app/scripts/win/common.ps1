
# 這個檔要存成 UTF-8 帶 BOM：Windows PowerShell 5.1 沒有 BOM 會把中文當成 Big5 讀壞。

# 中文輸出：node 印的是 UTF-8，主控台也要用 UTF-8 才不會亂碼
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Continue'

# 專案根目錄（這個檔在 scripts\win\ 底下）
$ROOT = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
Set-Location $ROOT
[Environment]::CurrentDirectory = $ROOT  # .NET 的檔案函式看這個，不看 Set-Location
$LMS = Join-Path $env:USERPROFILE '.cache\lm-studio\bin\lms.exe'

# 停在這裡等人按 Enter 再結束（視窗才不會一閃就關）；回傳 不會回來
function Wait-Close([int]$Code = 0) {
  Read-Host '按 Enter 關閉' | Out-Null
  exit $Code
}

# .env 裡有沒有符合 pattern 的那一行（只回答有沒有，不印內容）；回傳 $true／$false
function Test-EnvKey([string]$Pattern) {
  (Test-Path (Join-Path $ROOT '.env')) -and [bool](Select-String -Path (Join-Path $ROOT '.env') -Pattern $Pattern -Quiet)
}

# 命令列含有 pattern 的程序（例如 'src/discord.js'）；Name 給了只找那個執行檔；回傳程序清單
function Find-Proc([string]$Pattern, [string]$Name = 'node.exe') {
  Get-CimInstance Win32_Process -Filter "Name='$Name'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -replace '\\', '/') -like "*$Pattern*" }
}

# 結束命令列含有 pattern 的程序；回傳 結束了幾個
function Stop-Proc([string]$Pattern, [string]$Name = 'node.exe') {
  $n = 0
  foreach ($p in @(Find-Proc $Pattern $Name)) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; $n++ } catch { }
  }
  $n
}

# 本機這個埠有沒有人在聽（最多等半秒）；回傳 $true／$false
function Test-Port([int]$Port) {
  $c = [Net.Sockets.TcpClient]::new()
  try { $c.ConnectAsync('127.0.0.1', $Port).Wait(500) -and $c.Connected } catch { $false } finally { $c.Dispose() }
}

# 跑一個指令（第一個是程式，後面是參數）：輸出和錯誤同時印在視窗、寫進紀錄檔（UTF-8）。
# Fresh 是先清空紀錄檔（像 tee），不給就接在後面（像 tee -a）；回傳 無
function Invoke-Logged([string]$Log, [string[]]$Cmd, [switch]$Fresh) {
  $path = Join-Path $ROOT $Log
  New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
  $w = [IO.StreamWriter]::new($path, -not $Fresh, [Text.UTF8Encoding]::new($false))
  $w.AutoFlush = $true
  $rest = @($Cmd | Select-Object -Skip 1)  # 一定要是陣列：只有一個參數時才不會被拆成一個個字
  # 錯誤輸出每行會變成 ErrorRecord，原本那行字在 TargetObject（直接轉字串的話空行會變成 RemoteException）
  try {
    & $Cmd[0] @rest 2>&1 | ForEach-Object {
      $s = if ($_ -is [Management.Automation.ErrorRecord]) { "$($_.TargetObject)" } else { "$_" }
      Write-Host $s; $w.WriteLine($s)
    }
  } finally { $w.Dispose() }
}
