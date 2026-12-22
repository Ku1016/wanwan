

. "$PSScriptRoot\common.ps1"
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { Write-Host '❌ 找不到 cloudflared（還沒裝）'; exit 1 }
New-Item -ItemType Directory -Force (Join-Path $ROOT 'logs'), (Join-Path $ROOT 'data') | Out-Null
Stop-Proc 'memory-view.js --serve' | Out-Null   # 舊的可能沒有登入保護，一定要換掉
Stop-Proc '--url http://127.0.0.1:3011' 'cloudflared.exe' | Out-Null
Start-Sleep 1
node scripts/memory-view.js --password *> $null   # 確保有密碼檔（這裡不顯示）
# 背景跑、輸出接到紀錄檔：用 cmd 的 >> 才能接在後面
Start-Process cmd -WorkingDirectory $ROOT -WindowStyle Hidden -ArgumentList '/c', 'node scripts\memory-view.js --serve --no-open >> logs\memory-view.log 2>&1'

if (-not (Find-Proc 'workbench/server.js')) { Start-Process cmd -WorkingDirectory $ROOT -WindowStyle Hidden -ArgumentList '/c', 'node workbench\server.js >> logs\bench.log 2>&1' }
for ($i = 0; $i -lt 20; $i++) { if (Test-Port 3011) { break }; Start-Sleep 1 }
$tlog = Join-Path $ROOT 'logs\tunnel.log'
Set-Content -Path $tlog -Value $null
Start-Process cmd -WorkingDirectory $ROOT -WindowStyle Hidden -ArgumentList '/c', 'cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3011 >> logs\tunnel.log 2>&1'
$URL = ''
for ($i = 0; $i -lt 40; $i++) {
  $m = Select-String -Path $tlog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($m) { $URL = $m.Matches[0].Value; break }
  Start-Sleep 1
}
if (-not $URL) { Write-Host '❌ 開不起來，看 logs\tunnel.log'; exit 1 }

$CODE = ''
for ($i = 0; $i -lt 30; $i++) {
  $CODE = curl.exe -s -m 8 --doh-url https://1.1.1.1/dns-query -o NUL -w '%{http_code}' "$URL/data.json" 2>$null
  if ($CODE -eq '000' -or -not $CODE) { $CODE = curl.exe -s -m 8 -o NUL -w '%{http_code}' "$URL/data.json" 2>$null }
  if ($CODE -eq '401' -or $CODE -eq '200') { break }
  Start-Sleep 2
}
if ($CODE -ne '401') {
  Stop-Proc '--url http://127.0.0.1:3011' 'cloudflared.exe' | Out-Null
  Remove-Item (Join-Path $ROOT 'data\tunnel-url') -ErrorAction SilentlyContinue
  Write-Host "❌ 安全檢查沒過（沒登入回 $CODE），已經關掉通道"
  exit 1
}
[IO.File]::WriteAllText((Join-Path $ROOT 'data\tunnel-url'), "$URL`n")
Write-Host "✅ $URL"
exit 0
