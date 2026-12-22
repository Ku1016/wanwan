

# 她用 voice_say 時 Discord／QQ 程序會來這裡要聲音；沒開的話她的語音會改成文字發出。載入約 1～2 分鐘。

. "$PSScriptRoot\scripts\win\common.ps1"
$PY = 'D:\samplevoice-rvc\venvs\voxrvc\Scripts\python.exe'
if (-not (Test-Path $PY)) { Write-Host "❌ 找不到語音用的 Python（$PY）"; Wait-Close 1 }
if (Test-Port 7862) { Write-Host '✅ 語音已經開著了（127.0.0.1:7862）'; Wait-Close 0 }
if (Test-Port 7861) { Write-Host '❌ webdemo（7861）開著：先關掉它再開，兩個一起開顯卡會不夠'; Wait-Close 1 }
Write-Host '載入中：看到「聽寫準備好了」就聽得到（約 15 秒），「準備好了（cosyvoice）」才講得出聲（再 1～2 分鐘）…'
Invoke-Logged 'logs\voice.log' $PY, (Join-Path $ROOT 'voice\server.py') -Fresh
Wait-Close 0
