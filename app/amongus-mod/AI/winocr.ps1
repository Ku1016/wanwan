# 用 Windows 內建的文字辨識（Windows.Media.Ocr，英文）讀圖片裡的字：powershell -File winocr.ps1 圖1.png 圖2.png … 或 資料夾（讀裡面全部的 png）
# 每張圖印一行 JSON：{"file": 路徑, "lines": [{"text": 字, "x": 左, "y": 上, "w": 寬, "h": 高}]}（SPEC FR-32，讀會議聊天室和名牌上的名字）
# 這個檔要存成有 BOM 的 UTF-8：Windows PowerShell 5.1 讀沒有 BOM 的檔會用 Big5 解，中文註解會把下一行吃掉
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)
$ErrorActionPreference = 'Stop'  # 任何一張圖出錯就整個停下來、結束碼不是 0；不停的話迴圈會接著跑，壞掉的那張會印出上一張圖的字
if ($Paths.Count -eq 1 -and (Test-Path $Paths[0] -PathType Container)) { $Paths = @(Get-ChildItem $Paths[0] -Filter *.png | Sort-Object Name | ForEach-Object FullName) }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8  # 預設是 Big5，辨識出的特殊字元 Python 會解不開
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
# 等 WinRT 的非同步呼叫做完；回傳結果
function Wait-Op($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if (-not $engine) { throw '這台 Windows 沒有英文（en-US）的文字辨識，一張圖都讀不了：先在 Windows 的語言設定裝好英文的文字辨識再跑' }
foreach ($p in $Paths) {
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path $p).Path)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($result.Lines | ForEach-Object {
      $r = $_.Words | ForEach-Object { $_.BoundingRect }
      $x = ($r | Measure-Object X -Minimum).Minimum; $y = ($r | Measure-Object Y -Minimum).Minimum
      @{ text = $_.Text; x = [int]$x; y = [int]$y; w = [int](($r | ForEach-Object { $_.X + $_.Width } | Measure-Object -Maximum).Maximum - $x); h = [int](($r | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum - $y) }
    })
  $stream.Dispose()
  [Console]::Out.WriteLine((@{ file = $p; lines = $lines } | ConvertTo-Json -Compress -Depth 4))
}
