
# Docker Desktop 沒開就打開它 → 啟動 qq\docker-compose.yml 的容器 → 等它準備好。
# 設定和步驟見 qq\說明.md。停掉：在 qq 資料夾執行 docker compose down（QQ 登入狀態會留著）。
. "$PSScriptRoot\scripts\win\common.ps1"
$fromBridge = [bool]$env:SNOWLUMA_FROM_BRIDGE

# 從 QQ 橋接的啟動檔叫過來時直接回去（那邊會停下來給人看），自己點開時停在這裡；回傳 不會回來
function Done([int]$Code) { if ($fromBridge) { exit $Code } else { Wait-Close $Code } }

Set-Location (Join-Path $ROOT 'qq')
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host '== 打開 Docker Desktop =='
  $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (-not (Test-Path $dd)) { Write-Host '❌ 打不開 Docker Desktop（有裝嗎？）'; Done 1 }
  Start-Process $dd
  for ($i = 0; $i -lt 60; $i++) { docker info *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 2 }
  docker info *> $null
  if ($LASTEXITCODE -ne 0) { Write-Host '❌ 等了 2 分鐘 Docker 還沒好，等它開好再點一次'; Done 1 }
}
Write-Host '✅ Docker 開著'

Write-Host '== 啟動 SnowLuma =='
docker compose up -d
if ($LASTEXITCODE -ne 0) { Write-Host '❌ 啟動失敗，看上面的訊息'; Done 1 }

Write-Host '等它準備好（最多 2 分鐘）…'
$st = ''
for ($i = 0; $i -lt 60; $i++) {
  $st = docker inspect -f '{{.State.Health.Status}}' snowluma 2>$null
  if ($st -eq 'healthy') { break }
  Start-Sleep 2
}
if ($st -eq 'healthy') {
  Write-Host '✅ SnowLuma 好了'
  Write-Host '   管理頁：http://127.0.0.1:5099（帳號 admin）'
  Write-Host '   遠端桌面（看 QQ、掃碼）：http://127.0.0.1:6081'
} else {
  Write-Host "⚠️ 狀態是「$(if ($st) { $st } else { '不明' })」，最後幾行紀錄："
  docker compose logs --tail 15 snowluma 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch '(?i)passw|密码|密碼|credential' }
}
if (-not $fromBridge) { Write-Host ''; Write-Host '可以關掉這個視窗了（SnowLuma 會在背景繼續跑）' }
Done 0
