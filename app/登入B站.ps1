
# Windows 會開一個 Chrome 視窗到 B 站登入頁，掃頁面上的 QR Code；Chrome 用的是暫時的資料夾，登入完就刪，cookie 只存 data\bili.json
. "$PSScriptRoot\scripts\win\common.ps1"
node scripts/bili-login.js
Wait-Close 0
