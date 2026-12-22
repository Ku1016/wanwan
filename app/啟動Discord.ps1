
#   1. 開她翻舊記憶用的兩個本機模型：LM Studio 的向量模型、重排模型（開不起來她照樣能聊天，只是沒有回憶卡）
#   2. 她自己的程式沒在跑就順便開（另一個視窗）
#   3. 在這個視窗跑 Discord 程序（紀錄同時寫到 logs\discord.log）
# 需要 .env 裡有 DISCORD_TOKEN（Token 不要貼到別的地方）
. "$PSScriptRoot\scripts\win\common.ps1"
$EMBED = 'text-embedding-bge-m3'

if (-not (Test-EnvKey '^DISCORD_TOKEN=.')) {
  Write-Host '❌ .env 裡沒有 DISCORD_TOKEN：到 Discord Developer Portal 的 Bot 頁面產生 Token，加一行 DISCORD_TOKEN=… 到 .env'
  Wait-Close 1
}
if (Find-Proc 'src/discord.js') { Write-Host '✅ Discord 程序已經在跑了'; Wait-Close 0 }

Write-Host '== 1/2 她翻舊記憶用的模型 =='
if (Test-Path $LMS) {
  & $LMS server start *> $null
  if (-not (& $LMS ps 2>$null | Select-String -SimpleMatch $EMBED -Quiet)) {
    & $LMS load $EMBED -c 2048 -y *> $null
    if ($LASTEXITCODE -ne 0) { Write-Host '⚠️ 向量模型載入失敗（她翻不到舊記憶，其他照常）' }
  }
} else { Write-Host "⚠️ 找不到 LM Studio 的 lms（$LMS）：向量模型沒開，她翻不到舊記憶，其他照常" }
& "$ROOT\scripts\win\start-reranker.ps1"


if (-not (Find-Proc 'src/her.js')) { Write-Host '順便開汀晚（另一個視窗）…'; Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$ROOT\啟動汀晚.ps1`"" }

Write-Host '== 2/2 Discord =='
$Host.UI.RawUI.WindowTitle = '汀晚的 Discord'
Invoke-Logged 'logs\discord.log' 'npm.cmd', 'run', 'discord' -Fresh
Wait-Close 0
