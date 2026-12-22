



. "$PSScriptRoot\scripts\win\common.ps1"

$desk = Join-Path $ROOT 'desktop'
$exe = Join-Path $desk 'out\汀晚工作台\汀晚工作台.exe'
$stamp = Join-Path $desk 'out\汀晚工作台\resources\app\root.txt' # 打包最後一步才寫，它的時間就是打包的時間
$old = -not (Test-Path $exe) -or -not (Test-Path $stamp) -or [bool](@('main.js', 'routes.js', 'icon.png', 'icon.ico', 'build.ps1') | Where-Object { (Get-Item (Join-Path $desk $_)).LastWriteTime -gt (Get-Item $stamp).LastWriteTime })
if ($old) {
  if (Get-Process -Name '汀晚工作台' -ErrorAction SilentlyContinue) { Write-Host 'App 的程式有更新：關掉 App 後再點一次就會重新打包'; Start-Process -FilePath $exe; exit 0 }
  Write-Host '打包 App 中（第一次要一兩分鐘）…'
  try { & (Join-Path $desk 'build.ps1') } catch { Write-Host "❌ 打包失敗：$($_.Exception.Message)"; Wait-Close 1 }
}
Start-Process -FilePath $exe -WorkingDirectory $ROOT
