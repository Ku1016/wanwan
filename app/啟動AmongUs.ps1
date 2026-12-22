
# 依序開 走路的神經網路（amongus-mod\AI\play_wanwan.py）、她那份遊戲（D:\wanwan\amongus\game，你自己那份不動）、她的身體（src/au.js）。
# 遊戲開起來停在主選單：要進哪一局（自由練習、開房、進房）由你在遊戲視窗裡點；進到一局裡她才有 au 工具。
# 要先：汀晚的程式開過一次（要用它產生的密碼）。她要不要玩、做什麼是她決定，這裡只是讓她在遊戲裡有身體。關掉這個視窗她就動不了。
. "$PSScriptRoot\scripts\win\common.ps1"

$AU = 'D:\wanwan\amongus'
if (Find-Proc 'src/au.js') { Write-Host '✅ 她在 Among Us 裡的身體已經開著了'; Wait-Close 0 }
foreach ($need in "$AU\game\Among Us.exe", "$AU\venv\Scripts\python.exe", "$AU\models\walk-v1.pt") {
  if (-not (Test-Path $need)) { Write-Host "❌ 找不到 $need"; Wait-Close 1 }
}
Remove-Item Env:WANWAN_AU_TEACHER -ErrorAction SilentlyContinue   # 腳本老師是錄訓練資料用的，她玩的時候不開

if (-not (Find-Proc 'play_wanwan.py' 'python.exe')) {
  Write-Host '開走路的神經網路（另一個視窗）…'
  $env:PYTHONIOENCODING = 'utf-8'
  Start-Process -FilePath "$AU\venv\Scripts\python.exe" -ArgumentList 'play_wanwan.py' -WorkingDirectory (Join-Path $ROOT 'amongus-mod\AI') -WindowStyle Minimized
}
if (-not (Find-Proc 'wanwan/amongus/game' 'Among Us.exe')) {

  $full = "$AU\builds\Neuro.full.dll"; $plugin = "$AU\game\BepInEx\plugins\Neuro.dll"
  if ((Test-Path $full) -and ((Get-FileHash $full).Hash -ne (Get-FileHash $plugin).Hash)) { Copy-Item $full $plugin -Force; Write-Host '模組換回她用的完整版' }
  Write-Host '開她那份 Among Us…'
  Start-Process -FilePath "$AU\game\Among Us.exe" -WorkingDirectory "$AU\game"
}

$Host.UI.RawUI.WindowTitle = '汀晚的 Among Us 身體'
Invoke-Logged 'logs\au.log' 'npm.cmd', 'run', 'au'
Wait-Close 0
