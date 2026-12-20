# LaTeX Workspace 第一版

2026-12-20，開發機 UTC+8。[正式服務](https://latex.momonong.me/) 已通過合成稿的公開 HTTPS 驗收。首次部署的本機版本為 `b7b5f69726d78cf24ae734ee59860a4b00c37f7ba2ba61f545daff475330449d`。初次部署與後續 Git 主線整合分開進行。正式站公開[對應原始碼](https://latex.momonong.me/workspace-source.tar.gz)。本機分支保留本次的決策與證據。

## 採用決策

[第一階段](coltex-evaluation.md)在 ColTex v0.0.6 重現跨作者撤回、未決建議進入投稿檔，以及 Reviewer 能修改指令。後續由使用者交付其餘工作並明確授權限定部署。據此採用[方案 A](review-design.md)，保留作者編輯器、檔案、版本、Yjs 協作、編譯器及 PDF.js，獨立建置送審與權限層。原版待審專案沒有直接遷入。只使用公開模板與合成稿。

| 關係 | 可做的事 |
|---|---|
| Owner | 編輯草稿、管理成員、建立送審版、檢視舊版、決定每一筆建議及討論 |
| Editor | 即時編輯、編譯、管理檔案、檢視歷次送審稿與 ZIP，參與討論 |
| Reviewer | 讀最新送審文章與 PDF、提出文字建議、留言、回覆、撤回自己的未決建議 |
| Viewer | 讀取、縮放和下載最新 PDF。需要留言時由擁有者改給審閱權 |
| 非成員 | 專案資源回應 404。未登入的專案清單回應 401 |

帳號邀請與專案授權分開。邀請由管理員建立，有效期與信箱可指定，由邀請人自行傳送，不會自動寄信。專案擁有者再加入成員，預設可審閱。「複製審閱連結」不授予權限。管理員識別與首次登入憑證不納入版本控制。請更換初始密碼並啟用雙步驟驗證。

## 資料與決策流程

1. [角色入口](../coltex/apps/web/src/App.tsx)先取得伺服器角色。[權限層](../coltex/apps/server/src/projects/service.ts)限制原草稿、編譯、歷史、ZIP、Git 及即時協作管道。舊追蹤修訂寫入已關閉。只在前端隱藏按鈕無法達到此目的。
2. 擁有者建立版本時，[擷取程序](../coltex/apps/server/src/proof/editions.ts)在專案鎖內儲存目前文件、讀取來源與文件 ID。送審作業使用獨立的暫存專案重新完整編譯，ZIP 取自這批原始檔。編譯失敗、有未解引用、缺字或 PDF 無效均拒絕建立該版。每次限 80 MiB 原始檔、其中 TeX 合計 2 MiB，TeX 採 UTF-8，PDF 限 80 MiB。
3. [資料庫遷移](../coltex/apps/server/drizzle/0042_workspace_proofs.sql)保存具名版號、時間、摘要值、固定 PDF、原始 ZIP、文字投影與私人位置資料。審閱者只取得最新版可見文字與討論。專案刪除會連帶刪除其送審版與審閱紀錄。版本不可變的範圍是現有應用的正常操作。
4. [文章投影](../coltex/apps/server/src/proof/text.ts)讀取正文及支援的分檔，避開前言、註解及已辨識的指令、公式與環境。以文件 ID、原文片段、UTF-16 範圍、引文及字素邊界定位，僅替換安全的連續文字。未嘗試完整模擬 TeX 展開，無法辨識的複雜稿請以 PDF 核對。送審前也應檢查投影是否顯示非預期文字。
5. [審閱 API](../coltex/apps/server/src/proof/routes.ts)保存提案、原文、修改者、回覆、時間、狀態及事件。寫入比對前一筆完整狀態，並行更新衝突時拒絕覆蓋。接受前重新確認權限與唯一匹配，寫入套用意圖與操作前歷史，再核對磁碟及 Y.Doc 本文，以一個 Yjs 交易修改選定區間。保留操作後歷史。原文變動、重複、危險替換或服務中斷，都轉請人工確認。跨資料庫與檔案的操作沒有共同 ACID 交易，若中斷需比對草稿和歷史再處置。
6. [PDF 標註](../coltex/apps/web/src/proof/ProofPdf.tsx)使用版號、頁次、正規化矩形與引文。選字建議一律人工確認，框選圖表只供討論。作者接受後要重新送審才會更新其他人看到的版本。未決提案、拒絕與撤回不修改草稿或既有投稿檔。ZIP 包含專案中其他檔案，授權成員下載後的平台外複本無法撤回。

## 介面與實測

作者第一次開啟預設 Visual Editor 加 Editor Only，亦可切 Code、雙欄或 PDF Only，拖曳欄線或使用方向鍵調整。審閱者預設從文章開始，點選段落或選字後輸入建議，右欄提供原文、修改內容、修改者及決策。窄螢幕分頁切換並用可收合的討論欄。審閱頁約每八秒更新，作者編輯使用即時 WebSocket。帳號與專案識別用來區分本機偏好和閱讀位置，跨裝置不保證同步。

採用 design-taste-frontend 的 framed-sheet 方向，seed 1608562961，搭配 UI/UX Pro Max 的觸控、可讀性和鍵盤規則。字體為本機 Geist Variable 與 Georgia 系統襯線後備。登入頁示意稿使用自繪曲線與英語範例。登入視窗量測 1440、768、390 px 無失敗或警告。審閱元件與三份樣式檔的靜態檢查無失敗，八處陰影提示包括選取狀態與紙張邊界，保留後檢視實際畫面。英文試稿不隨介面語言翻譯。

| 實際畫面 | 桌機 | 窄螢幕 |
|---|---|---|
| 正式站匿名登入 | [繁中 1440](evidence/v1/guest1440.png) | [繁中 390](evidence/v1/guest390.png) |
| 開發機作者 | [視覺化](evidence/v1/ws-author.png) · [原始碼與 PDF](evidence/v1/ws-split.png) | 另有模擬資料的觸控尺寸測試 |
| 開發機審閱 | [英文提案與討論](evidence/v1/ws-review.png) · [繁中](evidence/v1/ws-zh1366.png) · [PDF](evidence/v1/ws-pdf.png) | [繁中 390](evidence/v1/ws-zh390.png) |

### 開發機隔離測試

- 開發機以 Node 24.24.0、pnpm 11.26.0、Playwright 1.62.1、Chromium 151 測試。前後端及 compiler 型別檢查通過，文字定位四案例、web 和 compiler 各五個測試檔通過。翻譯檢查另列出示意稿英文字和上游未使用字串。未將上游全套後端測試視為已通過。
- [五帳號測試](evidence/v1/workspace.json)驗證兩版不變性、未決提案隔離、重疊衝突、留言、回覆、人工確認、拒絕、撤回、接受與避免重複套用。64 筆拒絕案例包含 40 次 403、24 次 404。已接受後逐位元組核對原始檔。
- [瀏覽器操作](evidence/v1/workspace-ui.json)包括實際 PDF 文字選取與框選、重載、閱讀模式和五個寬度。另以全新瀏覽器身分操作[一次性邀請、註冊、預設分享、連結、等待送審及第一筆留言](evidence/v1/workspace-invite.json)。[兩位作者斷線重連](evidence/v1/workspace-sync.json)刻意造成分歧後約 187 ms 恢復同步，重建服務後核對草稿、審閱紀錄與協作者開啟結果。延遲屬單次本機觀測。
- [編譯與模板](evidence/v1/matrix-private.json)十二次建置及[文獻矩陣](evidence/v1/private.json)六次建置均成功。涵蓋三引擎、BibTeX、私有快取 Biber、IEEE、ACM、Elsevier、混排、匯入和再匯入。另驗證 [Overleaf 公開 IEEE 範例](evidence/v1/gallery.json)瀏覽器上傳後編譯、下載、原檔逐位元組比對。模板矩陣是在調整邀請介面前執行，編譯引擎和模板未更動。CAS-DC 短摘要重疊的上游限制仍需人工檢查。
- [重現方式](../evaluation/README.md)僅供空白隔離實驗。已關閉本次五個開發容器、回收六個合成資料卷、測試登入檔與大型傳輸副本。保留相依套件、建置快取、獨立上游核對目錄及暫存測試紀錄，未全域清除 Docker。

### 主機與外部 HTTPS

CJScope SX 的 Intel i7-7700 有四核心八執行緒，系統可見 15,358 MiB RAM。Ubuntu 26.04.1、systemd 259。開發機以 Docker 建置並匯出檔案系統。CJScope 沿用 systemd，使用 RootDirectory、私有網路、PID 與檔案掛載，不需安裝 Docker。主機上只新增 127.0.0.1:18690。原有兩項使用者服務仍為 active，未調整防火牆或 IP 轉送。`ufw.service` active (exited) 與 UFW 實際停用有別，`ENABLED=no` 的檔案時間早於部署。

編譯服務與網站的網路命名空間不同。只有編譯服務能取得其受保護的佇列 socket 掛載，Valkey 端建立它，權限 0600。編譯服務只允許 AF_UNIX，編譯服務有獨立 rootfs，未掛載網站資料庫或個人家目錄。已核對唯讀來源、唯讀 rootfs、獨立工作區及專案 ID。首次編譯因 worker 缺 CAP_SETUID 回報 spawn EPERM，隔離對照測試定位到顯式 User 指令。移除該重複指令，保留原能力上限和 NoNewPrivileges 後，實際抽樣四個不同專案 UID，子程序有效權能皆為零，seccomp 與 NoNewPrivileges 啟用。詳見 [CJScope 操作記錄](../deploy/cjscope/README.md)。

| CJScope 私網合成稿 | Worker | 請求耗時 | 驗證 |
|---|---:|---:|---|
| pdfLaTeX 與 BibTeX | 1,349 ms | 1.38 s | PDF、文獻、交叉引用、獨立送審版與 ZIP |
| XeLaTeX 與 BibTeX | 2,822 ms | 2.85 s | 繁中與英文、Noto Serif CJK TC、日誌無缺字或未解析引用 |
| LuaLaTeX 與 Biber | 19,536 ms | 19.55 s | 私有 PAR 快取、文獻、交叉引用 |

三份皆為新專案清潔編譯。編譯器設為並行 1、90 秒、2 CPU、3 GiB RAM、512 tasks，單專案子程序限制 256。該次含獨立送審編譯的單元累計約 25.94 CPU 秒，cgroup 記憶體峰值約 360 MiB。網站約 189 MiB、PostgreSQL 約 88 MiB、Valkey 約 6 MiB 各自峰值，非同時總量。檔案系統約 8 GiB，受保護安裝封存約 2.9 GiB，上一版前端 295 MiB，回收傳輸副本後可用約 182 GiB。這些數值來自依序執行的單次量測。

HP 的 Caddy 以原 Tunnel 接收請求，經專用 SSH 轉發到 CJScope。兩端僅回環連接埠。主機公鑰固定，使用獨立金鑰及來源和目的限制。維護認證只留在管理程序記憶體，沒有借用個人密碼作站內密碼。初始管理員在私網建立後才開放入口。完整停啟過本站 target，核對帳號保存及首次設定關閉。未重啟整台主機。

HP 第一次預檢發現執行期間 KaChing 已更新共用主檔，停止切換。核對備份、該次候選、現役主檔、已載入設定與差異後，只追加一行獨立站點 import。完整候選與臨時站點通過，備份後驗證、reload、讀回。主程序 PID 維持 1379。HP 目錄用原有擁有者、私有群組鎖及驗證器，先試算後比對修訂值更新兩筆私有節點，公開清單無新增卡片。此為首次發布時的狀態。後續加入通用 LaTeX 排版入口，採用獨立網域，公開首頁只用固定的匿名專案端點確認登入要求。

[公開瀏覽器收據](evidence/v1/live.json)為正式站的一個管理帳號與兩個分頁。已驗證 HTTPS 登入、Secure 與 HttpOnly、邀請頁沒有 AI 群組、預設可審閱、兩條 WSS 雙向編輯與保存、PDF 重編譯、SyncTeX 原始碼第 7 行到 PDF 第 1 頁再回第 7 行、留言重載、PDF 不含留言、ZIP 正文完全一致。測試完成後刪除該輪合成專案並登出，未在正式站邀請真人。另以獨立 HTTPS 請求檢查 TLS 1.3、HTTP 308、健康 200、匿名專案 401、非本站 Origin 403、內部路由 404、首頁及目錄 200、ArchDuel 401。公開原始碼 SHA-256 為 `9a800d24ca2c0e79ed97ee61958f22280d56351e591767fcb3be38f68ed426fe`。

### 2026-12-20 上線後的防火牆核對

[主機可達性與隔離演練](cjscope-network-check.md)記錄本機、區網、公開網站和家用路由器四層的證據。已另獲授權在實機啟用 UFW，只允許兩個管理來源與 HP 到 Projects 的指定連線。未更改 SSH 驗證、DNS 或 Tunnel。

## 上游維護及回復

- `origin` 保留 `momonong/latex-workspace`，`upstream` 為 [ColTex](https://github.com/coltexeditor/coltex)。原始起點 `d93cc4e`，隔離評估 `c6e9629`，完整上游匯入 `cca7842`。匯入對照 [v0.0.6](https://github.com/coltexeditor/coltex/tree/15c85de82da08d469a812383c477a7d08400d23c) 的 1,288 個檔案內容與模式。保留 LICENSE、NOTICE、上游建置與相依鎖檔。上游和本機分別用 SHA-1 和 SHA-256。
- 日後在獨立、已核對的 SHA-1 checkout 取新穩定版。確認發行、授權、依賴及遷移後，在本專案乾淨的工作分支執行 `scripts/upstream.sh "$mirror" "$next_sha1" > "$patch"`。使用目前固定版會列出本地已修改的上游檔案。新版本須為固定版後代，工具檢查路徑、輸出完整二進位差異到指定檔案，未直接修改工作樹。若發生衝突，先人工逐檔比對。檢查修補內容後才以 `git apply --directory=coltex "$patch"` 套用，通過回歸後同步 `scripts/coltex-base` 並記錄來源 SHA。沒有直接跨物件格式 merge。
- `scripts/source.sh` 從已提交的程式、單元及說明產出網站對應原始碼，排除站台資料、HP 維護目錄及 Git 參照。部署時以實際下載位元組比對。見 [修改聲明與建置](../WORKSPACE.md)。保留上游依賴聲明，未進行所有字型、字典、套件與模板的法律審核。
- 現場設定與操作紀錄亦放在 selfhost-servers 的 `docs/latex-workspace-2026-12-20.md` 和三份獨立 config 片段。首頁變更在獨立工作目錄整合，套用現場增量，保留其他服務差異。服務目錄和 Caddy 的回復需先檢查是否有後續修改。回復本站前端有保留的 `previous/dist-d89bfcd`。回復設定或應用與資料庫回復分開處理，不得用空白初始化覆蓋既有資料。

## 已知限制與下一輪工作

1. 尚未驗證異機加密備份及完整還原。應以相同時間點保護 PostgreSQL、專案及歷史、實例秘密與服務設定，再以獨立還原環境比對來源、PDF、留言及決策。正式使用前另留原稿和版本 ZIP。ZIP 沒有收錄全部討論。
2. 審閱文章只支援可辨識正文。文字跨指令、重複片段、複雜 macro、條件式與部分模板要透過 PDF 和人工修訂。保守策略可能使可接受的文字變成待確認。尚無將 PDF 座標自動套用到原始碼、版間搬移意見或逐版視覺差異頁。可利用已保存的快照檔案及來源摘要逐檔比對，先做唯讀比較，不以模糊比對自動寫入。
3. 目前服務按單一應用實例設計，送審工作一次一份。每版在 PostgreSQL 留完整 ZIP 與 PDF，尚無每人磁碟配額、異機備援、高併發壓測或不受信任租戶隔離認證。僅邀請信任的共同作者，避免把未授權資料放入服務。外部 AI、MCP、內建網路設定均未開啟，遠端文獻同步等外網整合不在本次驗收範圍。
4. 真實教授、醫師共同審閱、手機及平板實機仍待使用者驗收。測試使用 Chromium 151，舊版瀏覽器對 PDF.js 新 API 的支援不完整。未用私人論文、病患資料或未授權研究內容。
