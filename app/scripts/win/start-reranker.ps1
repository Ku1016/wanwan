# 開重排模型（bge-reranker-v2-m3，FR-07 的遺忘機制用；Windows 版 start-reranker.sh）：LM Studio 的 API 沒有重排，改跑它內建的 llama-server（不用另外安裝）。

# 找不到顯示卡版或它的元件（vendor）就退回處理器版（avx2）。已經開著就跳過；找不到就只提醒，遺忘退回只看時間，不影響啟動。
$PORT = 1235
try {
  if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 "http://127.0.0.1:$PORT/health").Content -match 'ok') { Write-Host '✅ 重排模型已經開著'; return }
} catch { }
$base = Join-Path $env:USERPROFILE '.cache\lm-studio'
$backs = Join-Path $base 'extensions\backends'
function Pick-Backend($filter) {
  Get-ChildItem $backs -Directory -Filter $filter -ErrorAction SilentlyContinue |
    Sort-Object { [version]($_.Name -replace '^.*-(\d+(\.\d+)+)$', '$1') } | Select-Object -Last 1
}
$dir = Pick-Backend 'llama.cpp-win-x86_64-nvidia-cuda12-avx2-*'
$vendor = Join-Path $backs 'vendor\win-llama-cuda12-vendor-v2'



$free = 0
try { $free = [int](((& nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits) | Select-Object -First 1).Trim()) } catch { }
$gpu = [bool]($dir -and (Test-Path $vendor) -and $env:XIAXI_RERANK_GPU -ne '0' -and $free -ge 1200)
if (-not $gpu) { $dir = Pick-Backend 'llama.cpp-win-x86_64-avx2-*' }
$BIN = if ($dir) { Join-Path $dir.FullName 'llama-server.exe' } else { '' }
$GGUF = Join-Path $base 'models\gpustack\bge-reranker-v2-m3-GGUF\bge-reranker-v2-m3-Q8_0.gguf'
if (-not $BIN -or -not (Test-Path $BIN) -or -not (Test-Path $GGUF)) { Write-Host '⚠️ 找不到重排模型或 llama-server，遺忘只看時間'; return }
$logs = Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
# 在 llama-server 的資料夾裡跑，它才找得到旁邊的 dll；自己一個隱藏的程序，關掉 Discord 視窗也不會跟著關
if ($gpu) { $env:PATH = "$vendor;$($dir.FullName);$env:PATH" } # 顯示卡版要找得到 CUDA 的 dll
$more = if ($gpu) { @('-ngl', '99') } else { @() }
Start-Process -FilePath $BIN -WorkingDirectory $dir.FullName -WindowStyle Hidden `
  -ArgumentList (@('-m', $GGUF, '--reranking', '--host', '127.0.0.1', '--port', $PORT, '-c', '2048') + $more) `
  -RedirectStandardOutput (Join-Path $logs 'reranker.log') -RedirectStandardError (Join-Path $logs 'reranker.err.log')
Write-Host "✅ 重排模型啟動中（port $PORT，$(if ($gpu) { '顯示卡' } else { '處理器' })；顯示卡剩 $free MiB）"
