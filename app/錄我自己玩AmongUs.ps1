
# Neuro 的報告／鑽通風口／殺人三個數值是神經網路從真人對局學的，要有真人按下去那一刻的錄影）。

# 等你玩完關掉遊戲 → 把模組換回她用的完整版。錄影存在 D:\wanwan\amongus\game\BepInEx\plugins\NeuroRecordingsHuman。
# 錄的是：你的位置和移動、看得到的人和屍體、附近的通風口和任務、有沒有按報告／殺人／鑽通風口；不錄聊天和語音。
# 她在玩的時候不能錄（同一份遊戲）；錄的時候她也不能玩。
. "$PSScriptRoot\scripts\win\common.ps1"

$AU = 'D:\wanwan\amongus'
$plugin = "$AU\game\BepInEx\plugins\Neuro.dll"
$record = "$AU\builds\Neuro.record.dll"
$full = "$AU\builds\Neuro.full.dll"
$out = "$AU\game\BepInEx\plugins\NeuroRecordingsHuman"
foreach ($need in "$AU\game\Among Us.exe", $record, $full) {
  if (-not (Test-Path $need)) { Write-Host "❌ 找不到 $need"; Wait-Close 1 }
}
if (Find-Proc 'src/au.js') { Write-Host '❌ 她在 Among Us 裡的身體開著：先關掉「汀晚的 Among Us 身體」那個視窗再錄'; Wait-Close 1 }
if (Find-Proc 'wanwan/amongus/game' 'Among Us.exe') { Write-Host '❌ 她那份 Among Us 已經開著：先把它關掉再錄'; Wait-Close 1 }
Stop-Proc 'play_wanwan.py' 'python.exe' | Out-Null   # 走路的神經網路用不到，開著的話模組會以為是她在玩

$before = @(Get-ChildItem $out -Filter *.gymbag2 -ErrorAction SilentlyContinue).Count
Remove-Item Env:WANWAN_AU_TEACHER -ErrorAction SilentlyContinue
Remove-Item Env:WANWAN_AU_APPROACH -ErrorAction SilentlyContinue
Copy-Item $record $plugin -Force
Write-Host '✅ 模組換成「只錄不操作」的版本了。開遊戲…（照平常玩；玩完直接關掉遊戲，這個視窗會把模組換回去）'
$game = Start-Process -FilePath "$AU\game\Among Us.exe" -WorkingDirectory "$AU\game" -PassThru
$game.WaitForExit()

Copy-Item $full $plugin -Force
$after = @(Get-ChildItem $out -Filter *.gymbag2 -ErrorAction SilentlyContinue).Count
Write-Host "✅ 模組換回她用的完整版了。這次多了 $($after - $before) 個錄影檔，現在共 $after 個（太短的一局、不到 100KB 的不會留）。"
Wait-Close 0
