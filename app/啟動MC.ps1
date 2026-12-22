
# 伺服器沒開就先另開一個視窗開它（啟動MC伺服器.bat），等它好了再開她的身體（src/mc.js）；關掉這個視窗她就離開遊戲。

. "$PSScriptRoot\scripts\win\common.ps1"

if (Find-Proc 'src/mc.js') { Write-Host '✅ 她在 Minecraft 裡的身體已經開著了'; Wait-Close 0 }
if (-not (Test-Port 25565)) {
  Write-Host '先開 Minecraft 伺服器（另一個視窗）…'
  Start-Process cmd.exe -ArgumentList '/c', "`"$(Join-Path $ROOT '啟動MC伺服器.bat')`""
  for ($i = 0; $i -lt 180; $i++) { if (Test-Port 25565) { break }; Start-Sleep 1 }
  if (-not (Test-Port 25565)) { Write-Host '❌ 等了 3 分鐘伺服器還沒好：看一下伺服器那個視窗寫了什麼'; Wait-Close 1 }
}

$Host.UI.RawUI.WindowTitle = '汀晚的 Minecraft 身體'
Invoke-Logged 'logs\mc.log' 'npm.cmd', 'run', 'mc', '--', '--play'
Wait-Close 0
