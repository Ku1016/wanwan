# 資料範圍與第三方元件

[首頁](../README.md) · [開發指南](development.md)

## 這份公開版包含什麼

公開版本保留核心程式、工作台、遊戲模組原始碼、技術摘要、允許公開的測試與重播程式。測試與範例中的帳號、群組和名稱經過替換。公開版使用「星夢」作為示例名稱。回覆示範使用虛構情境。公開版另寫了表達學習與回覆提示，示範數量也較少，因此語氣和選樣結果可能不同。

私人版本歷史、對話資料庫、日記、人設、語料、個人工作紀錄、開發助手設定、雲端憑證、語音參考、遊戲存檔及安裝包不隨專案提供。依賴本機外掛、包含對話摘句、工具紀錄或無法確認來源的測試檔只在開發環境執行。

群聊原話測試使用虛構訊息與暫存資料庫。Among Us 收錄合成回放、評分練習與練習答案、離線比較摘要及相關程式。公開版不附真人對局、正式封存批、實際訓練資料、模型權重或檢查點。合成案例只能驗證指定情境，無法據此推論真人局的表現。

## 在自己的電腦上使用

請將金鑰留在本機，先確認可用的工具與收件對象再連接平台。啟用雲端服務後，所選供應商可能接收該回合的對話和附件。分享診斷資訊前請移除身分、對話、路徑及登入資料。

## 第三方元件

- [Among Us 模組](../app/amongus-mod) 以 Neuro-sama Among Us Plugin 為基礎，包含汀晚的通訊、顯示與遊戲控制調整。保留[原授權文件](../app/amongus-mod/LICENSE)和上游說明。
- [QQ 容器設定](../app/qq/docker-compose.yml) 改寫自 [zhx57/SnowLuma](https://github.com/zhx57/SnowLuma)，公開範本將連接埠綁定在本機。
- [桌面控制元件](../app/dsh-bridge/desktop-mac) 保留其 [MIT 授權](../app/dsh-bridge/desktop-mac/LICENSE)。
- [歌聲處理腳本](../app/scripts) 中的 `sing_pitch.py`、`sing_key_sl.py`、`sing_mix_sl.py`、`sing_rvc.py`、`sing_sep_sl.py` 改寫自 [luckui/dsh-singinglab](https://github.com/luckui/dsh-singinglab)。Copyright (c) 2026 luckui。請保留 [MIT 授權全文](singinglab-license.md)。
- 語音整合使用 DSH 的 `dsh-better-ears` 與 `dsh-omni` 介面。迷因查詢參考 thawline 的 `dsh-memewiki`，百科查詢參考 `chenkezhen480/dsh-world`，B 站整合參考 `dsh-fish`。
- 其餘套件及資源依各自的授權條款使用。此版本未為整個專案新增統一授權。
