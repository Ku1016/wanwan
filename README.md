<div align="center">
  <img src="app/workbench/assets/bg.webp" width="100%" alt="汀晚與白貓在月光下">
  <h1>汀晚 · Wanwan</h1>
  <p>讓同一個 AI 夥伴在 Discord、QQ 和遊戲之間延續對話。</p>
  <p>
    <a href="#快速開始">快速開始</a> ·
    <a href="docs/architecture.md">系統架構</a> ·
    <a href="docs/technical-brief.pdf">技術摘要 PDF</a> ·
    <a href="CHANGELOG.md">更新紀錄</a>
  </p>
</div>

## 一則訊息怎麼變成一次行動

群裡兩個人先後點歌，又有人問「我的那首呢？」。汀晚先核對提問者和群組，再找同一位成員的點歌原話。已交付的工作可以查到寄件紀錄。兩首歌都符合時，系統會保留歧義，讓她決定是否追問。

```mermaid
flowchart LR
  A[Discord · QQ] --> B[身分與對話範圍]
  B --> C[回合規劃]
  M[(記憶與來源)] --> C
  C --> D[回覆或行動]
  D --> E[聊天 · 語音 · 遊戲]
  E --> F[交付回執]
  F --> G[工作台與離線評估]
  F --> M
```

| 想了解 | 從這裡開始 |
| --- | --- |
| 如何判斷誰在對誰說話 | [訊息入口與回合規劃](docs/architecture.md) |
| 短句如何接回前情 | [記憶、時間和來源](docs/memory.md) |
| 怎麼區分接話、糾正和沒有證據 | [RSI 迭代評估](docs/learning.md) |
| 怎麼在本機重現、測試及設定服務 | [開發指南](docs/development.md) |
| 公開版收錄了哪些資料 | [資料範圍與第三方元件](docs/privacy.md) |

## 快速開始

使用 **Node.js 24** 和 npm。桌面測試還需要 **Python 3**，Windows 使用 `python` 或以 `PYTHON` 指定執行檔，macOS 使用 `python3`。以下指令會安裝核心相依套件並執行離線測試，無須登入聊天帳號或開啟遊戲。

```sh
git clone https://github.com/Ku1016/wanwan.git
cd wanwan/app
node -e "for (const d of ['../home','../runtime']) require('node:fs').mkdirSync(d,{recursive:true})"
npm ci
npm test
```

需要連接服務時，再參考 [環境變數範本](app/.env.example) 和 [開發指南](docs/development.md)。Windows 啟動檔在 `app/`，部分整合需要另行準備模型、外掛或遊戲環境。

## 程式導覽

| 目錄 | 職責 |
| --- | --- |
| [app/src](app/src) | 常駐程序、平台橋接、遊戲控制和技能 |
| [app/dsh-bridge/lib](app/dsh-bridge/lib) | 模型、記憶檢索、工具和語音處理 |
| [app/workbench](app/workbench) · [app/desktop](app/desktop) | 工作台頁面、用量檢視和 Windows 桌面程式 |
| [app/fabric-mod-1.21.4](app/fabric-mod-1.21.4) · [app/amongus-mod](app/amongus-mod) | 遊戲顯示模組與橋接原始碼 |
| [app/test](app/test) | 可公開的離線測試與合成案例 |

> 公開版提供程式與技術文件。實際人物、帳號、聊天資料庫、模型權重與世界存檔由使用者自行準備。請先閱讀[設定限制及授權說明](docs/privacy.md)。
