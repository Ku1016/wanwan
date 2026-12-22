

# 要先：.env 有 CHAT_BASE_URL、CHAT_API_KEY（DeepSeek）；自動回憶用的向量和重排模型由 Discord 啟動檔開（沒開就沒有回憶卡）。
. "$PSScriptRoot\scripts\win\common.ps1"

if (Find-Proc 'src/her.js') { Write-Host '✅ 汀晚已經在跑了'; Wait-Close 0 }
if (-not (Test-EnvKey '^CHAT_API_KEY=.')) { Write-Host '❌ .env 裡沒有 CHAT_API_KEY（DeepSeek 的金鑰），她的新腦問不了模型'; Wait-Close 1 }

$Host.UI.RawUI.WindowTitle = '汀晚'
Invoke-Logged 'logs\her.log' 'npm.cmd', 'run', 'her'
Wait-Close 0
