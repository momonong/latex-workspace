# LaTeX Workspace

[登入 LaTeX Workspace](https://latex.momonong.me/) · [協作與審閱說明](https://latex.momonong.me/#/help/collaboration) · [下載網站對應原始碼](https://latex.momonong.me/workspace-source.tar.gz)

用 LaTeX 製作講義、履歷、投影片、技術文件或論文。你可以在原始碼與視覺化編輯器之間切換，即時協作並編譯 PDF。受邀的審閱者可以直接建議修改文字、留言或在 PDF 上標註。**尚未接受的建議不會改動草稿或匯出的檔案。**

[正式版驗收與登入畫面](docs/workspace-v1.md#通用-latex-正式版) · [首頁服務卡](docs/evidence/v1/home-latex.png)

![繁中審閱畫面，右側為逐筆討論與人工確認提示](docs/evidence/v1/ws-zh1366.png)

## 本機新版

[使用者名稱、免註冊訪客與複製變更](docs/guest-reviews.md) 在開發分支驗證，未部署至上方正式網址。長期協作者可以使用帳號，信箱選填。短期合作可由作者為指定版本建立一人一條的限時連結。訪客無法修改草稿，作者可隨時撤銷。按「複製變更」可自行將文字貼到群組或其他工具。

## 第一次使用正式版

1. 作者登入後建立專案，或匯入 Overleaf ZIP。首次開啟使用視覺化編輯器及單欄。編輯模式與 PDF 版面可以獨立切換。
2. 核對編譯結果並等候儲存，開啟「送審與討論」建立具名版本。每版都有相同來源的 PDF 和 ZIP。
3. 共同作者尚未註冊時，由管理員在[邀請](https://latex.momonong.me/#/admin/invites)產生一次性連結，私下交給收件人。系統不會寄信。註冊後由專案擁有者在分享視窗選取帳號，再按「＋」。預設為可審閱。複製審閱連結給已加入的成員。
4. 審閱者點選句子或選取文字，提出修改或留言。圖表可以在 PDF 中框選。擁有者逐筆接受、拒絕或回覆。「待確認」的項目須回到草稿人工核對。
5. 定稿後再建立一版，檢查正式排版並從同一版下載 PDF 與原始碼 ZIP。ZIP 會包含專案檔案，分享前請檢查是否有多餘檔案或註解。

## 工程與驗證

- [第一版架構、部署、驗收、限制與復原](docs/workspace-v1.md)
- [上游 14 項選型測試與失敗重現](docs/coltex-evaluation.md)及[設計取捨](docs/review-design.md)
- [隔離重跑方式](evaluation/README.md)及[測試證據](docs/evidence/v1)
- [建置與修改聲明](WORKSPACE.md)、[AGPL-3.0 授權](coltex/LICENSE)及[第三方聲明](coltex/NOTICE)
- [CJScope 單元](deploy/cjscope)及[主機網路驗證](docs/cjscope-network-check.md)

以 ColTex v0.0.6 的可追溯快照為基底。原 repo 與上游未改寫。正式服務與 GitHub 的發布狀態分開記錄。
