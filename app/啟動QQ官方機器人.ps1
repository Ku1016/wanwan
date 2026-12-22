


. "$PSScriptRoot\scripts\win\common.ps1"

if (-not (Test-EnvKey '^QQBOT_APP_ID=.') -or -not (Test-EnvKey '^QQBOT_APP_SECRET=.')) { Write-Host '❌ .env 裡沒有 QQBOT_APP_ID 或 QQBOT_APP_SECRET：在 QQ 開放平台建好機器人後，「開發設置」看得到，各加一行到 .env'; Wait-Close 1 }
if (Find-Proc 'src/qqbot.js') { Write-Host '✅ QQ 官方機器人已經在跑了'; Wait-Close 0 }

# 汀晚自己的程式（跟 Discord、QQ 的啟動檔一樣順便開她）：沒在跑就另開一個視窗
if (-not (Find-Proc 'src/her.js')) { Write-Host '順便開汀晚（另一個視窗）…'; Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$ROOT\啟動汀晚.ps1`"" }

$Host.UI.RawUI.WindowTitle = '汀晚的 QQ 官方機器人'
Invoke-Logged 'logs\qqbot.log' 'npm.cmd', 'run', 'qqbot'
Wait-Close 0
