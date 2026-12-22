
# 要先：1. QQ 已在 SnowLuma 掃碼登入、OneBot 正向 WebSocket 開在 3001（照 qq\說明.md）；SnowLuma 沒在跑會自動先啟動
#       2. 要派小弟才需要開 DSH（她的插件裝好）

. "$PSScriptRoot\scripts\win\common.ps1"

if (-not (Test-EnvKey '^QQ_OWNER=[0-9]')) { Write-Host '❌ .env 裡沒有 QQ_OWNER：加一行 QQ_OWNER=你的QQ號'; Wait-Close 1 }
if (Find-Proc 'src/qq.js') { Write-Host '✅ QQ 橋接已經在跑了'; Wait-Close 0 }

# SnowLuma 沒在跑就先啟動它（Docker Desktop 沒開也會一起打開）
$running = docker inspect -f '{{.State.Running}}' snowluma 2>$null
if ("$running" -ne 'true') {
  $env:SNOWLUMA_FROM_BRIDGE = '1'
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$ROOT\啟動SnowLuma.ps1"
  $code = $LASTEXITCODE
  Remove-Item Env:SNOWLUMA_FROM_BRIDGE
  if ($code -ne 0) { Wait-Close 1 }
}
$port = if ($env:QQ_PORT) { [int]$env:QQ_PORT } else { 3001 }
if (-not (Test-Port $port)) {
  Write-Host "⚠️ 127.0.0.1:$port 沒有人在聽：OneBot WebSocket 沒開在這個埠（照 qq\說明.md）。橋接會一直重連，開好之後自己接上。"
}


if (-not (Find-Proc 'src/her.js')) { Write-Host '順便開汀晚（另一個視窗）…'; Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$ROOT\啟動汀晚.ps1`"" }

Invoke-Logged 'logs\qq.log' 'npm.cmd', 'run', 'qq'
Wait-Close 0
