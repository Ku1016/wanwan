#!/bin/zsh
# 開重排模型（bge-reranker-v2-m3，FR-07 的遺忘機制用）：LM Studio 的 API 沒有重排，改跑它內建的 llama-server（不用另外安裝）。
# 已經開著就跳過；找不到就只提醒，遺忘退回只看時間，不影響啟動。
PORT=1235
curl -s -m 1 "http://127.0.0.1:$PORT/health" | grep -q ok && { echo "✅ 重排模型已經開著"; exit 0; }
BIN=$(ls -d "$HOME"/.lmstudio/extensions/backends/llama.cpp-mac-arm64-*/llama-server 2>/dev/null | sort -V | tail -1)
GGUF="$HOME/.lmstudio/models/gpustack/bge-reranker-v2-m3-GGUF/bge-reranker-v2-m3-Q8_0.gguf"
if [ ! -x "$BIN" ] || [ ! -f "$GGUF" ]; then echo "⚠️ 找不到重排模型或 llama-server，遺忘只看時間"; exit 0; fi
LOG="$HOME/Desktop/survival_ai/logs/reranker.log"
mkdir -p "${LOG:h}"
# 要在 llama-server 的資料夾裡跑，它才找得到旁邊的動態函式庫
(cd "${BIN:h}" && nohup ./llama-server -m "$GGUF" --reranking --host 127.0.0.1 --port "$PORT" -c 2048 >"$LOG" 2>&1 &)
echo "✅ 重排模型啟動中（port $PORT）"
