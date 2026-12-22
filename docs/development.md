# 開發指南

[首頁](../README.md) · [系統架構](architecture.md) · [資料範圍](privacy.md)

## 先跑離線測試

在儲存庫根目錄使用 Node.js 24。桌面測試需要 Python 3。先在 Windows 確認 `python --version` 或設定 `PYTHON` 執行檔路徑，在 macOS 確認 `python3 --version`。原生相依套件若沒有適用的預編譯檔，需另備對應平台的建置工具。

```sh
cd app
node -e "for (const d of ['../home','../runtime']) require('node:fs').mkdirSync(d,{recursive:true})"
npm ci
npm test
```

v2.867 公開版收錄 85 個測試檔。本機隔離驗證共 688 題，685 題通過，3 題因環境而跳過。

測試使用 Node.js 內建的測試執行器。只驗 Minecraft 啟動與接續時，可在同一目錄執行 `node --test test/mc-play.test.js`。部分平台或外掛測試會因環境不同而跳過。連線用的 `skill-test` 需要真的伺服器。

## 在 Windows 設定環境

以下命令從 `app/` 執行。前面建立的 `home/` 和 `runtime/` 分別存放個人筆記與執行資料。

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

先在本機填寫所選服務需要的設定。啟動聊天前先確認帳號、允許的群組、模型和花費上限。雲端模型、圖片與語音辨識可能產生費用。

| 功能 | 需要準備 | 入口 |
| --- | --- | --- |
| 聊天 | 模型與平台的憑證、允許的帳號及頻道 | [核心程序](../app/src/her.js) · [QQ 設定](../app/qq/說明.md) |
| 工作台 | Windows 與獨立的 Electron 相依套件 | [桌面程式](../app/desktop) |
| Minecraft | Paper 1.21.4、Java 21 以上及獨立遊戲環境 | [顯示模組](../app/fabric-mod-1.21.4) |
| Among Us | 相容的遊戲版本與模組建置環境 | [模組原始碼](../app/amongus-mod) |

## 桌面應用程式

在 `app/` 下執行以下命令。主專案和桌面應用程式各自管理套件。

```powershell
Set-Location desktop
npm ci
node node_modules/electron/install.js
Set-Location ..
```

## 移植限制

部分啟動檔預期 `D:\wanwan` 的目錄配置及本機安裝的工具。換機時請先核對路徑、服務埠和環境變數。語音模型、DSH 外掛、Paper 伺服器、遊戲安裝檔和建置工具均需另備。
