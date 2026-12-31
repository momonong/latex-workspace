# LaTeX Workspace

[登入 LaTeX Workspace](https://latex.momonong.me/) · [協作與審閱說明](https://latex.momonong.me/#/help/collaboration) · [下載網站對應原始碼](https://latex.momonong.me/workspace-source.tar.gz)

用 LaTeX 製作講義、履歷、投影片、技術文件或論文。你可以在原始碼與視覺化編輯器之間切換，即時協作並編譯 PDF。受邀的審閱者可以直接建議修改文字、留言或在 PDF 上標註。**尚未接受的建議不會改動草稿或匯出的檔案。**

[正式版驗收與登入畫面](docs/workspace-v1.md#通用-latex-正式版) · [首頁服務卡](docs/evidence/v1/home-latex.png)

要同時保留幾種寫法，請開啟左側的「版本」→「新增版本」。各版可分別編輯、編譯與分享。打開想更新的版本，按「比較版本」，即可對照兩到三版的段落、PDF 和文獻引用。擁有者可預覽並逐段採用。**新版本只有擁有者能開啟，需另外共用。** [圖解與操作說明](docs/draft-versions.md)

![繁中審閱畫面，右側為逐筆討論與人工確認提示](docs/evidence/v1/ws-zh1366.png)

## 在手機或 iPad 交給自己的電腦改稿

在[設定 → 連接我的 AI](https://latex.momonong.me/#/settings/connect-ai)配對信任的電腦，確認個人訂閱的自動加值或額外用量已關閉，再啟動連接程式。以擁有者開啟「AI 寫作 → 交給我的電腦」，選擇一個檔案和 Codex 或 Claude Code。兩者都選就會各建一版。完成後回到任務紀錄比較與逐段採用。詳見[配對、安全與驗收](docs/desktop-tasks.md)。

## 連接自己的 Codex 或 Claude Code

安裝含遷移 `0048` 的版本後，可從「設定 → 連接我的 AI」複製連線指令，在瀏覽器選擇草稿、權限與期限。第一次建議只選練習稿，用「只改新副本」搭配範本權限。回到專案「AI 寫作」選擇任務後，可在同一台電腦開啟 Codex 或 Claude Code，核對預填文字再送出。未能開啟時可複製任務。見[連線方式、權限和測試範圍](docs/agent-connections.md)。

## 邀請同學使用

站主在[邀請](https://latex.momonong.me/#/admin/invites)按「預設試用設定」，再親自建立一次性團隊管理員連結。團隊管理員可發出 5 份一般成員邀請。新成員可自行開專案，共編另由專案擁有者授權。站主可於[管理使用者](https://latex.momonong.me/#/admin/users)調整名額與個人 AI 上限。內建 GPT 需另行開通，贈額未通過檢查時會鎖定送出。個人 MCP 連線另由使用者授權。見[操作與權限說明](coltex/apps/web/src/pages/help/docs/zh-TW/admin.md)。

## 邀請別人閱讀或審閱

短期合作時，專案擁有者開啟一份送審版，按「邀請訪客」，填入顯示名稱，選「僅閱讀」或「可審閱」和有效期限，再私下傳送連結。**一人一條，免註冊。** 第一個按下「開啟文件」的人會領取連結，之後要用同一個瀏覽器開啟。訪客不能修改草稿，擁有者可隨時撤銷。

長期協作者可以使用正式帳號，以使用者名稱登入，信箱選填。舊帳號仍可用信箱登入，在「設定 → 帳號」查看使用者名稱。要轉告群組時，按「複製變更」並檢查文字後自行貼上。系統不會自動傳送或呼叫模型。

[圖解、權限與限制](docs/guest-reviews.md) · [正式上線與測試範圍](docs/guest-reviews.md#正式上線與驗證範圍)

## 第一次使用正式版

1. 作者登入後建立專案，或匯入 Overleaf ZIP。首次開啟使用視覺化編輯器及單欄。編輯模式與 PDF 版面可以獨立切換。
2. 核對編譯結果並等候儲存，開啟「送審與討論」建立具名版本。每版都有相同來源的 PDF 和 ZIP。
3. 短期審閱可直接邀請訪客。要跨裝置或持續追蹤最新送審版，請由管理員在[帳號邀請](https://latex.momonong.me/#/admin/invites)產生註冊連結，私下交給收件人。註冊後由專案擁有者在分享視窗選取帳號，再按「＋」。預設為可審閱。複製成員審閱連結給已加入的成員。
4. 審閱者點選句子或選取文字，提出修改或留言。圖表可以在 PDF 中框選。擁有者逐筆接受、拒絕或回覆。「待確認」的項目須回到草稿人工核對。
5. 定稿後再建立一版，檢查正式排版並從同一版下載 PDF 與原始碼 ZIP。ZIP 會包含專案檔案，分享前請檢查是否有多餘檔案或註解。

## 工程與驗證

- [可編輯版本的正式部署與資料驗證](docs/draft-versions.md#正式部署與資料驗證)
- [第一版架構、部署、驗收、限制與復原](docs/workspace-v1.md)
- [上游 14 項選型測試與失敗重現](docs/coltex-evaluation.md)及[設計取捨](docs/review-design.md)
- [隔離重跑方式](evaluation/README.md)及[測試證據](docs/evidence/v1)
- [建置與修改聲明](WORKSPACE.md)、[AGPL-3.0 授權](coltex/LICENSE)及[第三方聲明](coltex/NOTICE)
- [CJScope 單元](deploy/cjscope)及[主機網路驗證](docs/cjscope-network-check.md)

以 ColTex v0.0.6 的可追溯快照為基底。原 repo 與上游未改寫。正式服務與 GitHub 的發布狀態分開記錄。
