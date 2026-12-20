# ColTex v0.0.6 隔離實測與採用決策

> 本文保留第一階段的當時判斷。後續採用方案 A，沿用 ColTex 作者功能並獨立實作送審與審閱。[已部署的第一版與驗證紀錄](workspace-v1.md)列出新的權限、測試和限制。

2026-12-20（開發機 UTC+8），LaTeX Workspace 第一階段。

**暫不直接採用。** ColTex 能從原始碼建置，作者編輯、協作、編譯及文件還原都值得沿用。但在同一段待審文字內，Editor 的新內容會被歸給 Reviewer，後者能用一般「撤回」操作連同前者的字一起移除。還原歷史版本只恢復當時的字，未恢復當時的提案。這兩件事會直接影響研究論文的作者歸屬和定稿正確性。依採用條件，停在選型決策，尚未把上游引入本 repo。

推薦保留 ColTex 的作者工具，獨立儲存送審快照、建議與決策。見[架構與選項](review-design.md)及[重跑方式](../evaluation/README.md)。

## 最關鍵的三個重現案例

1. **跨作者撤回。** 原句為 `Our baseline shows a stable response.`。Reviewer 在 Visual 模式把 `stable` 改成 `statistically significant`。Editor 在中間加入 `and practically `。伺服器的 review API 把整段 `statistically and practically significant` 都列為同一位 Reviewer 的插入。Reviewer 按一次 Withdraw，原句回到 `stable`，待審數為零，Editor 的補字消失。另以 `reproducible` 和 `readily reproducible` 重現相同行為。這證明目前草稿與待審清單會失去該修改，未推論所有備份皆無法復原。見[撤回前](evidence/overlap-reviewer.png)、[撤回後](evidence/overlap-after.png)與 [conflict 測試](../evaluation/conflict.cjs)。
2. **待審內容成為輸出。** Reviewer 建議 `stable → reliable`。未接受前，讀回 `main.tex`、匯出 ZIP、重新編譯後擷取 PDF 文字、瀏覽器 PDF.js 文字層及手動儲存的歷史檔均為 `reliable`。[同頁畫面](evidence/pending-owner.png)同時顯示未決差異與已採用該字的預覽。另一案例中儲存有待審 `statistically significant` 的版本，撤回後還原它，原稿包含新字，review API 回傳零筆修訂。再還原基準版，原始碼逐字相同。
3. **Visual 模式仍可動到命令。** 更改一般英文單字並切換模式，整份合成稿只改了指定字詞，註解、空白、Macro、標籤、引用與公式均保持。另以 Reviewer 在 Visual 選取自訂 `\measure{index}` 的指令名換成 `metric`，定義仍是 `\measure`。作者尚未接受，編譯已回報 `Undefined control sequence.`，撤回後原稿完全復原且編譯成功。[留言與指令測試](../evaluation/anchors.cjs)

[多帳號測試紀錄](evidence/browser.json)保留了取回的句子、角色、權限回應、留言、版本、版面尺寸及重開檢查。範例為合成測試稿。截圖中的人名皆為本機測試帳號。

## 測試基準

- 原 repo 起點為 `main` 的 `d93cc4ea4b899cbae576b96daa316d6e0c8b3d5a2d9e88e0e36fb321199bfd43`，原本只有 README。保留 `origin` 指向 `momonong/latex-workspace`，本機分支為 `test/coltex-evaluation`。尚未加入 `upstream` 或變更遠端。
- 交叉核對 [GitHub 最新正式發行](https://github.com/coltexeditor/coltex/releases/tag/v0.0.6)、Git 標籤解參照與 main。當時最新非草稿、非預發行版本是 v0.0.6，發布時間 2026-10-27 11:40:26 UTC。實測用 [15c85de82da08d469a812383c477a7d08400d23c](https://github.com/coltexeditor/coltex/tree/15c85de82da08d469a812383c477a7d08400d23c) 的獨立 detached checkout，結束時 Git 乾淨。這是發行狀態，沒有據此推定成熟度。
- Ubuntu 24.04.5 x86_64，主機可見 24 CPU、125 GiB RAM。Docker Desktop 4.98.0，Engine 29.9.2，Compose 5.6.1，VM 可見 24 CPU 和 7.75 GiB。測試端 Node 22.22.2、Playwright 1.62.1、Chromium 151.0.7922.34。應用端 Node 24.24.0、pnpm 11.26.0、PostgreSQL 18、Valkey 9.2.2、TeX Live 2026 standard、latexmk 4.88、BibTeX 0.99e、Biber 2.22。
- 兩個 ColTex 映像均用上游 Dockerfile 和 frozen lockfile 建置，未使用 ColTex 預建成品。保留上游基底、套件及建置時下載的資產。執行期使用[實驗覆寫檔](../evaluation/lab.yml)將資料放入專用卷，worker 僅見唯讀 projects、可寫 outputs 與 work。應用、資料庫與 worker 無對外路由，測試用 TCP 轉送器只發布到 IPv4 loopback。未接 AI、外部儲存、SSO、郵件、遠端網路或研究資料。
- 下文「原版」指原始碼及編譯器原有 Biber 行為，仍使用上述實驗網路、資源與卷設定。「私有快取」額外使用 [biber.yml](../evaluation/biber.yml)，兩者的應用程式碼相同。全數為開發機實測，未連線 CJScope、HP 或改動 Cloudflare。

## 14 項驗證

| 項目 | 結果與邊界 |
|---|---|
| 1. 公開建置、自架 | 通過。從 Git 原始碼建置 server（含 web）及 compiler，空資料卷初始化、邀請、讀寫、編譯、下載與重開均實際操作。未測一鍵安裝器或其他 CPU 架構。 |
| 2. 閉源、收費、外部依賴 | 此核心路徑在執行期斷外網、未輸入商業金鑰下完成。五個帳號、四人同專案正常。未見必要的付費或私有服務，未涵蓋每個可選整合或證明無任何容量上限。建置需要公開套件與資產。 |
| 3. 引擎 | 三者實際跑過。pdfTeX 1.40.29、XeTeX 0.999998、LuaHBTeX 1.24.0 均有成功 PDF 和編譯日誌。LuaLaTeX + Biber 在原版失敗，與引擎獨立的對照見下。 |
| 4. 文獻、圖表、公式、交叉引用 | BibTeX 成功，Biber 有可驗證的修法。分檔稿含 PNG、tabular、equation、ref、eqref、cite、自訂 Macro。檢查 PDF 嵌圖、文字、參考文獻、未解析引用及渲染。官方樣本圖為 2 × 4 像素含透明遮罩，另有模板可見示意圖。 |
| 5. 期刊模板 | IEEE conference/journal、ACM sigconf/journal、Elsevier elsarticle/CAS-DC 共六份都建成 PDF。CAS-DC 短摘要有重疊，詳見下文。未做投稿規範認證。 |
| 6. 繁中混排 | XeLaTeX 自動偵測 xeCJK，使用 Noto Serif CJK TC。PDF 文字抽取與[頁面渲染](evidence/view-xetex-1.png)核對「繁體中文與 English 混排，臺灣學術研究。」未涵蓋全部 CJK 字型和斜體。實際開啟[繁中 Reviewer](evidence/zh-review.png)及英文介面。 |
| 7. Overleaf ZIP | 官方驗收 ZIP 原檔兩項內容完全一致。另用官方範本頁公開的 IEEE Bare Demo 原文在本機封裝 ZIP，透過 Chromium 上傳、編譯、下載 PDF 和 ZIP，`bare.tex` 逐位元組一致。合成四檔 ZIP 亦驗過再匯入、再編譯。未登入 Overleaf SaaS 匯出使用者專案。 |
| 8. 即時編輯、重連、保存 | Owner 和 Editor 同時修改不同句子，Viewer 收到兩邊更新。強制關閉 Editor 的協作 WebSocket 並暫拒重連，雙方各改一處，確認[離線時](evidence/offline.png)兩端內容不同。重新開放後兩次分別在 733、377 ms 內同步，等自動儲存後直接讀檔逐字一致。容器停止重啟及保留卷全組重建後，四個帳號可重開、待審紀錄與已解決留言保留，拒絕後還原預期文字。未測離線關頁、斷電或跨機備援還原。 |
| 9. 權限 | Owner 分享成功。Editor 寫檔 204、改設定 200、分享 403。Reviewer 改設定、直接寫檔、關追蹤、自行接受建議均 403。Viewer 在瀏覽器輸入不改本頁與伺服器，改設定 403。Editor 降為 Viewer 後直接寫檔 403，移除後讀取 404。非成員存取專案、檔案、ZIP、歷史、審閱及 PDF 皆 404。這些是正常授權流程的測試。 |
| 10. 留言、修訂與決策 | 選字留言、Owner 回覆及解決、Reviewer 自撤、Editor 拒絕、Owner 接受均由不同 Chromium context 操作並比對結果。前插一行時留言隨第 6 行移到第 7 行，整詞換掉後討論保留但引文為空。重疊修改與歷史還原未達要求。 |
| 11. Visual 保真 | 一般句子替換沒有整份重排。自訂指令與部分 bibliography 語法仍直接顯示且能提議改動。尚無完整受保護語法層。 |
| 12. 模式與版面 | 桌面預設 Code + Split，Reviewer 也相同。可獨立切換 Visual/Code 和三種版面，雙欄從 642/642 px 改為 545/739 px。切換後仍在第 3 頁，重載保留 Visual + Editor only。同一瀏覽器 localStorage 偏好，未證明跨裝置同步。390 × 844 新開可切兩種單欄，工具列會截斷。桌面縮窄後[實際只見 PDF](evidence/phone-editor.png)，選項仍為 Editor only，重載後[恢復編輯區](evidence/phone-fresh.png)。僅測 Chromium 視窗。 |
| 13. 隔離與限制 | 實測兩個合成專案檔案權限、容器設定、無預設外網路由、超時及後續工作。通過所測邊界，未做敵意租戶安全認證。詳見下文。 |
| 14. 成本 | 記錄單一 worker 依序執行的服務端耗時、端到端請求耗時、CPU、RAM、磁碟。無正式主機容量及高併發結論。 |

### 編譯與版面細節

[完整編譯紀錄](evidence/compiles.json)中 `builds`、`templates` 和 `stock` 是原版，`private`、`matrix-private` 為私有快取。時間單位為 ms，以下以單次可重現觀測呈現。乾淨編譯清除專案工作目錄，仍會受作業系統快取影響。

| 合成稿或公開模板 | 原版 worker | 私有快取 worker | 私有快取 HTTP 往返 | 頁數 |
|---|---:|---:|---:|---:|
| pdfLaTeX + BibTeX，首次 | 1097 | 928 | 940 | 1 |
| 相同檔案，未清快取 | 71 | 60 | 68 | 1 |
| 匯出後重匯 | 1087 | 926 | 936 | 1 |
| XeLaTeX + BibTeX 混排 | 2107 | 1842 | 1860 | 1 |
| LuaLaTeX + Biber 分檔 | 13412，失敗 | 11647 | 11659 | 1 |
| IEEEtran 1.8b conference | 1188 | 1014 | 1027 | 1 |
| IEEEtran 1.8b journal | 1148 | 972 | 984 | 1 |
| acmart 2.20 sigconf | 1918 | 1766 | 1777 | 1 |
| acmart 2.20 journal | 2006 | 1836 | 1848 | 2 |
| elsarticle 3.5 | 1123 | 1126 | 1136 | 3 |
| cas-dc 2.4 | 1651 | 1505 | 1515 | 3 |

**Biber。** 原版以 pdfLaTeX 或 LuaLaTeX 搭配 BibTeX 均成功，換 Biber 均失敗。雖產生 PDF，文獻列表空白且有 undefined citation。用 worker 的專案 UID、環境和 PAR 目錄重跑 Biber，退出碼 30，記錄 `inc.lock: Read-only file system`。上游 [Dockerfile](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/services/compiler/Dockerfile) 預解壓共享唯讀快取，[sandbox.ts](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/services/compiler/src/sandbox.ts#L115-L154) 將各專案的 PAR 目錄連回它。用唯讀空掛載遮住共享目錄，讓原生邏輯改到各自工作區解壓，保留 rootfs 唯讀和專案權限。兩個最小 Biber 稿首次分別 3555、11604 ms，只改 .bib 後 1553、2096 ms，PDF 有新書名且舊書名消失。代價為每個實測 Biber 專案約 127 MiB，清除專案快取會再次解壓。上游原版未修正。

**CAS-DC。** 用內建極短摘要時，PDF 第 2 頁的橫線劃過關鍵字、Table 1 疊到最後一行。[短摘要](evidence/cas-detail.png)與[只加長合成摘要](evidence/cas-long-detail.png)對照可看到重疊消失，兩次仍有 overfull 警告。建議保留頁面比較，不能僅憑退出碼判斷投稿版面。

**SyncTeX。** 在瀏覽器選取主檔第 6 行 → Go to PDF 出現高亮 → 雙擊該段 PDF 回到第 6 行。另對子檔 `parts/methods.tex` 第 1 行查詢，框中心反查為第 1 行，左下邊界反查為第 8 行。PDF 批註應保留頁面、座標、版本與引文，不能靠單一回傳行號自動替換。

**ZIP 範圍。** [Overleaf 官方測試包](https://github.com/overleaf/overleaf/blob/e039ad26c5bf5422eb57b89fc7e57c75055e631d/services/web/test/acceptance/files/test_project.zip)的 main.tex 只有 `Test`，以此驗證容器格式和 PNG。正式瀏覽器流程另用 [IEEE Bare Demo](https://www.overleaf.com/latex/templates/ieee-bare-demo-template-for-conferences/ypypvwjmvtdf)。相同比對以檔名和檔案內容為準。上游 [zip.ts](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/apps/server/src/projects/zip.ts) 會篩除部分隱藏檔與建置產物，所以不保證所有 ZIP 都無損，也不包含 Overleaf 留言或歷史。

## 架構、隔離及實測成本

- React 19.3.1、Vite 8.3.4、CodeMirror 6、PDF.js 6.4.299 在瀏覽器執行。Visual 對同一份 LaTeX 套用裝飾和小工具，作者可保留原始文本。Fastify 5.12.7、better-auth 1.7.8、Hocuspocus 4.7.1 在同一 API 容器。Yjs 13.6.33 以檔案 ID 同步文字與修訂，PostgreSQL 存帳號、權限、討論和 Yjs 狀態，檔案在磁碟，歷史為各專案獨立 Git 快照。
- [collab/server.ts](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/apps/server/src/collab/server.ts#L208-L235) 依序寫文字和 Yjs 狀態。編譯及下載先要求同步寫入。[compile.ts](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/apps/server/src/routes/compile.ts#L50-L73) 透過 BullMQ 5.81.5 和 Valkey 傳遞工作，Node worker 複製來源後執行 latexmk，依 build ID 保存 PDF、log、SyncTeX 等產物。伺服器不是把任務綁定在不可變的送審版本上。這能解釋待審修改進入輸出，亦提示日後需處理排隊時改稿的一致性。
- [review/index.ts](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/packages/review/src/index.ts#L81-L98) 解析插入時取兩個相對位置間的**目前文字**。[拒絕邏輯](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/packages/review/src/index.ts#L212-L234) 刪除當前整個範圍，[撤回檢查](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/apps/server/src/review/service.ts#L264-L304) 看的是修訂紀錄的作者。Editor 插在該範圍裡的字一起被處理。既有 `baseText()` 也用副本拒絕所有建議，僅改編譯來源呼叫它，仍無法可靠分開作者新增的字。[歷史還原](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/apps/server/src/history/service.ts#L257-L289) 還原檔案並將差異同步至現行文件，沒有回放當時的整套審閱事件。

### 隔離驗證

上游 [Compose](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/docker-compose.yml) 的 compiler 使用共享 worker，根檔案系統唯讀，服務程序以 root 持有限定能力。正式採用前要保留 worker 切換 UID 的能力，單純改為一般帳號直接跑 worker 會失去上游的專案身分隔離。

| 查核 | 本次結果 |
|---|---|
| Docker 檢查 | 唯讀 rootfs，no-new-privileges，drop ALL 後只保留 CHOWN、DAC_OVERRIDE、FOWNER、KILL、SETGID、SETUID。/tmp 是 noexec tmpfs。/data/projects 唯讀，/data/outputs 和 /work 可寫。 |
| 工作身分 | 兩個專案分別以 UID/GID 424220818、703764013 執行權限檢查。有效能力為零，NoNewPrivs 為 1，每 UID 程序軟硬上限皆為 256。 |
| 檔案 | 來源根目錄 0700，工作根目錄 0711，個別工作目錄 0700，個別輸出目錄 0750。用相同的 worker runProcess + projectUser 做雙向 test -r，兩者都能讀自己的工作檔和輸出目錄，都不能讀對方的工作檔、來源檔及輸出目錄。 |
| 網路 | worker 只連 internal backend，路由表無預設路由。測試刻意也封閉 default 網路，因此不能據此宣稱上游原版 API 不會對外連線。啟用對外整合需另行設計。 |
| 測試額度 | worker 2 CPU、3 GiB、512 PID、1 件並行、90 秒，server 2 CPU、1600 MiB。另把 worker 上限縮到 1 秒，正常 LuaLaTeX 稿 1012 ms 回報 timeout，下一份 pdfLaTeX 379 ms 成功，後還原 90 秒。1 秒是驗證超時的測試值。 |

這是同容器內依身分隔離。記憶體與 CPU 上限屬於整個 worker，測試沒有施加耗盡記憶體或磁碟的負載。共用的佇列網路、暫存目錄、作業系統及無逐專案磁碟額度仍需評估。未對不受信任投稿者開放、未做長期壓力或安全稽核。上游內建審閱套件 19/19、編譯套件 15/15 通過，這些測例沒有覆蓋本報告所有情境。見[原始測試摘要](evidence/unit.txt)。

### 量測

Core Ultra 9 285K 開發機，在私有快取矩陣的 12 件編譯期間，於各容器讀取 cgroup v2，每約 0.25 秒一次，共 196 筆，約 50 秒。採樣程序自身與前後閒置時間也算入。未計瀏覽器、轉送器、建置期及 Docker VM 的其他成本。[採樣彙整](evidence/resources.json)

| 服務 | 累計 CPU 秒 | memory.current 取樣峰值 MiB | 匿名記憶體取樣峰值 MiB |
|---|---:|---:|---:|
| compiler | 26.03 | 1031.2 | 270.7 |
| server | 2.16 | 277.1 | 154.4 |
| PostgreSQL | 1.52 | 64.9 | 24.3 |
| Valkey | 1.21 | 14.6 | 9.3 |

worker 的最高取樣區間約 1.08 核，memory.current 含檔案快取。各欄峰值不一定同時出現。這組小稿無法預測大型博士論文、多人同時編譯或歷史 CJScope 主機的延遲。

- Docker 映像個別回報大小為 compiler 9.74 GB、server 1.73 GB、PostgreSQL 448 MB、Valkey 75 MB。這是映像邏輯大小，可能共用層，未計 BuildKit 暫存及 VM 檔案系統。
- 驗證期間累計 55 個測試專案，含重跑樣本。回收前來源 716 KiB、輸出 8.6 MiB、歷史 9.7 MiB、工作區 400 MiB、PostgreSQL 資料庫 10,557,119 bytes、Valkey 資料 424 KiB。三份 Biber 私有快取為工作區主要成本。保留版本、備份及快取回收要另訂額度。
- 結束時已移除專用容器、網路、六個合成資料卷、登入狀態和實驗環境密碼檔。保留本機測試映像及建置快取供可能的重驗，沒有清理共用 Docker 資源。獨立原始碼與暫存測試輸出約 36 MiB，持久證據在本 repo。

## 來源與授權

本節是工程盤點。若調整第三方元件或散布方式，需依實際成品再查條款。

- [根 manifest](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/package.json) 為 **AGPL-3.0-only**。依 [LICENSE](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/LICENSE) 和 [AGPL 第 13 條](https://opensource.org/license/agpl-3.0)，若提供修改版給遠端使用者，應顯著提供免費取得該版對應原始碼的網路方式。可在登入後提供對應執行版的下載，必須確保所有相關使用者可取得。保留上游版權、修改聲明與日期、授權和建置所需來源，不能只連上游首頁。原始碼包排除稿件、資料庫、帳號、環境檔和憑證。
- [NOTICE](https://github.com/coltexeditor/coltex/blob/15c85de82da08d469a812383c477a7d08400d23c/NOTICE) 列出 Overleaf 和 PilotDeck 的 AGPL 移植、CodeMirror 修補、Hunspell、Apache 2.0 的 OpenAI Skills、ip2region、地名資料、圖示、Zotero 商標及 CC BY-SA 3.0 的 CSL 等。若採用，原檔保留，對應的字典、字型、樣式與圖示授權亦逐項保留。部分前端資產由建置下載，需隨實際散布版提供必要標示。
- [npm 清單](evidence/npm.tsv)根據 pnpm 實際安裝的 manifest 依「套件名與版本」去重。web 建置階段 695，server 執行階段 359，compiler Node 執行階段 21，聯集 817。包含建置工具和間接依賴，沒有缺少宣告授權的項目。另見 72 個 .aff、71 份字典來源版權檔，不能以檔案數直接等同授權覆蓋率。未逐一審核 TeX Live、字典、基底 OS 套件及所有打包資產，這不是完整法律合規認證。
- 建置需 Docker Hub、npm、Debian、PostgreSQL 套件來源、Overleaf 字典與 ip2region。server 會複製 tailscaled 及 cloudflared 二進位，程式也含模型 SDK。實測無須啟用這些功能。沒有呼叫模型 API 或使用外部供應商金鑰。建議第一版移除或禁止啟動非必要外連和模型功能。TeX Live 基底有固定 digest，部分映像標籤、apt 來源會變動，未證明位元級可重現。
- [版本、雜湊與隔離紀錄](evidence/environment.txt)附上原始檔與映像識別。衍生版整合及授權交付尚未執行。
