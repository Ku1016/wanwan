

. "$PSScriptRoot\scripts\win\common.ps1"

if (-not (Find-Proc 'memory-view.js --serve')) { Start-Process cmd -WorkingDirectory $ROOT -WindowStyle Hidden -ArgumentList '/c', 'node scripts\memory-view.js --serve --no-open >> logs\memory-view.log 2>&1' }

if (Find-Proc 'workbench/server.js') { Write-Host '✅ 工作台已經開著了'; Start-Process 'http://127.0.0.1:3015'; Wait-Close 0 }
$Host.UI.RawUI.WindowTitle = '汀晚工作台'
Start-Process 'http://127.0.0.1:3015'
Invoke-Logged 'logs\bench.log' 'npm.cmd', 'run', 'bench'
Wait-Close 0
