


. "$PSScriptRoot\scripts\win\common.ps1"
& "$ROOT\scripts\win\start-tunnel.ps1"
if ($LASTEXITCODE -ne 0) { Wait-Close 1 }
Write-Host ''
Write-Host 'Discord 會私訊你連結，點了直接進工作台。連結也在這裡（裡面有通行碼，只顯示在這個視窗，不要傳給別人）：'
node scripts/memory-view.js --link 2>$null
Write-Host ''
Write-Host '網址會繼續開著。'
Wait-Close 0
