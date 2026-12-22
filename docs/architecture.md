# 系統架構

[首頁](../README.md) · [記憶檢索](memory.md) · [技術摘要](technical-brief.pdf)

## 對話回合

1. [QQ](../app/src/qq.js) 和 [Discord](../app/src/discord.js) 接收平台事件，整理發送者、收件處、引用與附件。顯示名稱可能重複，授權要核對帳號。
2. [常駐程序](../app/src/her.js) 接收事件。[群聊模組](../app/dsh-bridge/lib/group.js) 依群組處理各批訊息，保留回覆對象。
3. [規劃和寫稿](../app/dsh-bridge/lib/mai.js) 各自取用有限的上下文。規劃可選擇工具或沉默，寫稿階段需要接得到原話和已知結果。
4. 交付時核對目的地與回執。工作台可檢視決策、使用量和[後續反應](learning.md)。

## 遊戲回合

| 邊界 | 設計 |
| --- | --- |
| 規劃 | 模型從當下可見的高階工具中選動作，也能選擇等待。 |
| 執行 | [Minecraft 身體](../app/src/mc.js) 執行[技能](../app/src/skills)，回傳結果或具體障礙。 |
| 緊急反應 | [反射層](../app/src/control/reflexes.js) 在本機檢查危險，無須等待雲端模型。 |
| 局內資訊 | [Among Us 身體](../app/src/au.js) 按當局狀態提供行動。真人局的隱藏身分和目標不應出現在一般群聊。 |

## 工作台

[介面](../app/workbench/page.html) 搭配 [Electron 路由](../app/desktop/routes.js) 使用。記憶檢視移交[獨立執行緒](../app/scripts/memory-worker.js)計算。桌面程式有自己的相依套件，安裝步驟見[開發指南](development.md)。
