#!/bin/zsh
# 開外網網址看記憶庫（FR-07）：重開有登入保護的記憶庫 → 開 Cloudflare 免帳號通道 → 確認沒登入進不去才算成功，進得去就立刻關掉。
# 網址寫到 data/tunnel-url（Discord 機器人會私訊給主人）。每次重開網址都會變。
DIR="$HOME/Desktop/survival_ai"
cd "$DIR" || exit 1
mkdir -p logs data
pkill -f "memory-view.js --serve" 2>/dev/null   # 舊的可能沒有登入保護，一定要換掉
pkill -f "cloudflared tunnel .*--url http://127.0.0.1:3011" 2>/dev/null
sleep 1
node scripts/memory-view.js --password >/dev/null 2>&1   # 確保有密碼檔（這裡不顯示）
nohup node scripts/memory-view.js --serve --no-open >> logs/memory-view.log 2>&1 &
for i in {1..20}; do curl -s -m 1 -o /dev/null http://127.0.0.1:3011/status.json && break; sleep 1; done
: > logs/tunnel.log
nohup cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3011 >> logs/tunnel.log 2>&1 &
URL=""
for i in {1..40}; do URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' logs/tunnel.log | head -1); [ -n "$URL" ] && break; sleep 1; done
if [ -z "$URL" ]; then echo "❌ 開不起來，看 logs/tunnel.log"; exit 1; fi
# 安全檢查：從外面沒登入一定要被擋。檢查不通過就關掉（通道剛開可能還沒通，等一下再試；走 Cloudflare 的 DNS，系統可能還記著「查不到」）
CODE=""
for i in {1..30}; do CODE=$(curl -s -m 8 --doh-url https://1.1.1.1/dns-query -o /dev/null -w '%{http_code}' "$URL/data.json"); [ "$CODE" = "401" ] && break; [ "$CODE" = "200" ] && break; sleep 2; done
if [ "$CODE" != "401" ]; then
  pkill -f "cloudflared tunnel .*--url http://127.0.0.1:3011"
  rm -f data/tunnel-url
  echo "❌ 安全檢查沒過（沒登入回 $CODE），已經關掉通道"
  exit 1
fi
echo "$URL" > data/tunnel-url
echo "✅ $URL"
