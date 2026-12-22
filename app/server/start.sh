#!/bin/sh
# 啟動測試伺服器（Paper 1.21.4，需要 Java 21）。夏希用 1.21.4 原生連線；26.3 的遊戲靠 ViaVersion 也能進來。
# 指令可以用：echo "time set night" >> console.in
cd "$(dirname "$0")"
JAVA=/opt/homebrew/opt/openjdk@21/bin/java
touch console.in
tail -n 0 -f console.in | "$JAVA" -Xmx2G -jar paper.jar nogui
