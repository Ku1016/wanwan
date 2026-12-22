
# 汀晚自己的程式、Discord 和 QQ 程序、她在 Minecraft 裡的身體、工作台、記憶庫網頁、旁觀用的工具、Minecraft 伺服器（先存檔再關）、DSH（正常退出）、
# SnowLuma 容器（QQ 登入狀態留著）、她的聲音、重排模型，並把 LM Studio 的模型從記憶體卸載。

. "$PSScriptRoot\scripts\win\common.ps1"

Write-Host '停止汀晚、Discord、QQ、她在 Minecraft 裡的身體、工作台、記憶庫…'
foreach ($p in 'src/au.js', 'src/mc.js', 'src/discord.js', 'src/qq.js', 'src/qqbot.js', 'src/her.js', 'workbench/server.js', 'scripts/memory-view.js', 'scripts/spectate.js') { Stop-Proc $p | Out-Null }
Stop-Proc 'play_wanwan.py' 'python.exe' | Out-Null   # 她玩 Among Us 走路的神經網路（FR-32）
Stop-Proc 'wanwan/amongus/game' 'Among Us.exe' | Out-Null   # 她那份 Among Us（你自己那份不會被關）
Stop-Proc 'minecraft/tingwan-camera' 'javaw.exe' | Out-Null   # 看她視角用的遊戲視窗（你自己的遊戲不會被關）
Stop-Proc 'minecraft/tingwan-camera' 'java.exe' | Out-Null
Stop-Proc 'puppeteer_dev_chrome_profile' 'chrome.exe' | Out-Null
Stop-Proc 'app/desktop' '汀晚工作台.exe' | Out-Null
Stop-Proc 'app/desktop/node_modules/electron' 'electron.exe' | Out-Null   # 沒打包、直接跑 desktop 資料夾的

# DSH（她的群組那段和小弟）：正常關，不強制關（強制關可能弄壞她的對話紀錄）；她滑社群用的 Chrome 一起關
$dsh = @(Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue)
if ($dsh) {
  Write-Host '關閉 DeepSeek Harness…'
  $dsh | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  for ($i = 0; $i -lt 20; $i++) { if (-not (Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { break }; Start-Sleep 1 }
  if (Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue) {
    Write-Host '⚠️ DeepSeek Harness 還沒關掉（可能縮到右下角的系統匣了）：請在它的圖示上按右鍵手動結束'
  }
}
Stop-Proc 'data/social-chrome' 'chrome.exe' | Out-Null

# SnowLuma（QQ）：停容器不刪，QQ 登入狀態留著；Docker 沒別的容器在跑就把 Docker Desktop 也關掉
docker info *> $null
if ($LASTEXITCODE -eq 0) {
  if ((docker inspect -f '{{.State.Running}}' snowluma 2>$null) -eq 'true') {
    Write-Host '停止 SnowLuma（QQ）…'
    Push-Location (Join-Path $ROOT 'qq'); docker compose stop *> $null; Pop-Location
  }
  if (-not (docker ps -q 2>$null)) {
    docker desktop stop *> $null
    if ($LASTEXITCODE -ne 0) { Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null } }
  } else {
    Write-Host 'Docker 還有別的容器在跑，Docker Desktop 留著'
  }
}

if (Get-NetTCPConnection -LocalPort 25565 -State Listen -ErrorAction SilentlyContinue) {
  Write-Host '存檔並關閉 Minecraft 伺服器…'
  Add-Content -Path (Join-Path $ROOT 'server\console.in') -Value 'stop' -Encoding ascii
  for ($i = 0; $i -lt 30; $i++) { if (-not (Get-NetTCPConnection -LocalPort 25565 -State Listen -ErrorAction SilentlyContinue)) { break }; Start-Sleep 1 }
}

Stop-Proc '--url http://127.0.0.1:3011' 'cloudflared.exe' | Out-Null
Remove-Item (Join-Path $ROOT 'data\tunnel-url') -ErrorAction SilentlyContinue
Stop-Proc 'bge-reranker' 'llama-server.exe' | Out-Null                  # 重排模型（scripts\win\start-reranker.ps1 開的）
Stop-Proc 'voice/server.py' 'python.exe' | Out-Null
if (wsl -l -q 2>$null | ForEach-Object { $_ -replace "`0", '' } | Select-String -SimpleMatch 'Ubuntu-CosyVoice' -Quiet) {
  wsl -d Ubuntu-CosyVoice -u root -- pkill -f '^/opt/cv/bin/python voice/cosyvoice_server.py' *> $null
}

if (Test-Path $LMS) {
  Write-Host '把 LM Studio 的模型從記憶體卸載…'
  & $LMS unload --all *> $null
  if (& $LMS ps 2>$null | Select-String 'IDENTIFIER' -Quiet) { Write-Host '⚠️ 還有模型沒卸載，請到 LM Studio 手動退出' } else { Write-Host '✅ 模型都卸載了，記憶體已釋放' }
}

Write-Host '全部停止了。'

# 把各個啟動檔留下的黑色視窗也關掉，自己不停下來等人按 Enter，直接回桌面
if ($env:XIAXI_STOP_ALL -eq '1') {
  Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'cmd.exe' -or $_.Name -eq 'powershell.exe') -and $_.ProcessId -ne $PID -and $_.CommandLine -match '(啟動|查看手機工作台)[^\\"]*\.(bat|ps1)' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
  exit 0
}
Wait-Close 0
