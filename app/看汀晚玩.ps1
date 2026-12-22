
# 上面疊著她正在做什麼、上一個動作的結果、小地圖（F8 可以關）。關掉視窗就結束，不影響她。

# 手動補開視窗時她會重新連線一次，自動啟動時視窗先等她登入。
. "$PSScriptRoot\scripts\win\common.ps1"

# 沒有身體時，先提示再結束。等人按 Enter 不能佔住觀看鎖。
$autoCamera = $env:WW_AUTO_CAMERA -eq '1'
$body = Find-Proc 'src/mc.js' | Sort-Object CreationDate | Select-Object -First 1 |
  ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
if (-not $body) {
  Write-Host '她的 Minecraft 還沒開，請先開啟她的 Minecraft。'
  if ($autoCamera) { exit 1 }
  Wait-Close 1
}

# 自動重開時讓舊視窗有十秒正常退出。只看這次的身體與自己啟動的觀看程式。
$viewerLock = [System.Threading.Mutex]::new($false, 'Local\Wanwan-Minecraft-Viewer')
$acquired = $false
$viewer = $null
try {
  $null = $body.Handle
  $waitMs = if ($autoCamera) { 10000 } else { 0 }
  try { $acquired = $viewerLock.WaitOne($waitMs) } catch [System.Threading.AbandonedMutexException] { $acquired = $true }
  if (-not $acquired -or (Find-Proc 'scripts/camera-client.js') -or (Find-Proc 'tingwan-camera' 'javaw.exe') -or (Find-Proc 'tingwan-camera' 'java.exe')) {
    Write-Host '看汀晚玩的視窗已在啟動或已開啟。若停在連線中斷，請先關閉舊視窗。'
    exit 0
  }
  if ($body.HasExited) { exit 1 }
  $Host.UI.RawUI.WindowTitle = '看汀晚玩'
  $mirror = $env:CAMERA_MODE -ne 'spectate' -and -not $env:CAMERA_SERVER
  $viewer = Start-Process -FilePath 'node.exe' -ArgumentList 'scripts/camera-client.js' -WindowStyle Hidden -PassThru -ErrorAction Stop
  $null = $viewer.Handle
  while (-not $viewer.WaitForExit(500)) {
    if (-not $mirror -or -not $body.HasExited) { continue }
    # 限啟動器的直屬 Java 子程序及專用遊戲目錄。只送關窗請求，視窗尚未出現就稍後再試。
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($viewer.Id)" -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -in 'javaw.exe','java.exe' -and $_.CommandLine -like '*tingwan-camera*' } |
      ForEach-Object {
        try {
          $window = Get-Process -Id $_.ProcessId -ErrorAction Stop
          try { $null = $window.CloseMainWindow() } finally { $window.Dispose() }
        } catch { } # 視窗可能剛好關掉
      }
  }
  $result = $viewer.ExitCode
} finally {
  if ($viewer) { $viewer.Dispose() }
  $body.Dispose()
  if ($acquired) { $viewerLock.ReleaseMutex() }
  $viewerLock.Dispose()
}
if ($autoCamera) { exit $result }
Wait-Close $result
