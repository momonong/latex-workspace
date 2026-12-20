# CJScope 上線後網路核對

2026-12-20，台灣時間。初查階段維持原設定。後續經授權在 CJScope 啟用 UFW，未更改路由器或 SSH 認證。查閱的共用契約為 [selfhost-servers](https://github.com/momonong/selfhost-servers/tree/444f74d3a285941d77b1bd851329bdf3601717b4)。本文只保存本次風險與驗證結果，維運時仍要重讀當時的共用契約與主機現況。

## 正式變更

10 時 39 分（UTC+8）啟用 UFW。開機自動啟用，核心 IPv4 與 IPv6 都是 INPUT、FORWARD 預設 DROP，OUTPUT 預設 ACCEPT。只在當前實體介面開放三條 IPv4 來源規則。HP 與開發機可新建 SSH，Projects 僅限 HP，另有雙向 TLS。未為網站、協作、資料庫或編譯服務開放外部埠。舊紀錄中未確認的第三個來源未列入。管理裝置若變更 DHCP 位址，需先從仍有權限的端點或主機本機核對新的來源。

備份原始設定與受影響的核心參數後，先啟動八分鐘的獨立回復計時器。開發機的既有連線保持有效，兩端都有新的金鑰登入，HP 監測有新鮮取樣。開發機直連 Projects 逾時，核心記錄三個相符的封鎖封包。首頁、LaTeX、健康檢查、Projects 健康檢查回 200。LaTeX 匿名專案及 ArchDuel 回 401。正確來源的協作握手回 101，外站來源回 403。10 時 40 分驗證後取消計時器，保留備份。10 時 47 分在原定到期時間後再核對，計時器停用、回復未執行，兩套政策與規則仍生效。未重開機，也未取得家用路由器的外部轉發清單。

## 變更前的實機證據

從開發機向 CJScope 已知服務做區網連線測試，並在主機核對 socket、執行中的服務及網路命名空間。UFW 顯示 inactive，核心 nftables 沒有表或規則，IPv4 和 IPv6 的 iptables-save 都沒有規則。系統的 ufw.service 顯示 active (exited) 無法證明已有防護。

| 項目 | 已確認 | 待確認 |
|---|---|---|
| SSH | 區網可連。監聽所有 IPv4 和 IPv6 介面，允許一般使用者密碼與公鑰驗證 | 家外能否連入。額外的管理來源是否仍需使用 |
| Projects | 區網可建立 TCP 連線。來源限 HP，從 HP 不帶用戶端憑證實測 TLS 拒絕，經 Caddy 健康檢查回 200 | 家用閘道轉發規則 |
| LaTeX、ArchDuel | 兩個入口只聽回環位址。區網測試拒絕連線，HP 經 SSH 接入 | 防火牆變更後需要驗證全新 SSH 工作階段 |
| LaTeX 後端 | 網站、PostgreSQL、Valkey 共用只有回環介面的私有網路。編譯服務另有獨立網路，沒有 TCP 或 UDP 監聽 | 這項檢查只驗證網路層 |
| [公開網站](https://latex.momonong.me/) | HP Tunnel 紀錄與 Caddy 執行中路由一致。LaTeX 健康 200、匿名專案 401、Projects 健康 200、ArchDuel 匿名 401 | 家外直接連線與經 Cloudflare 存取是兩項獨立驗收 |

CJScope 對外介面只有私有 IPv4 和鏈路本地 IPv6，沒有全球可路由的 IPv6。家用閘道沒有回覆可用的 UPnP 閘道描述，NAT-PMP 位址查詢也沒有取得 WAN 類型。兩個可用測點均在家中。仍需核對 WAN、轉發規則（包含不同的外部埠號）、DMZ、UPnP 及 IPv6 入站政策。沒有取得清單不代表清單為空。外部測試須從已獲授權的獨立網路，對確認屬於本戶的目標進行。Cloudflare 的公開位址不能代替家用來源站。參考 [Cloudflare Tunnel 連線模式](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)。

04 時 06 分複核時，正式機的 UFW 仍為停用，設定檔時間早於這次部署。SSH、LaTeX、Projects 和 ArchDuel 單元均為 active。匿名查詢首頁、LaTeX 健康、Projects 健康皆回 200，LaTeX 專案與 ArchDuel 皆回 401，五次 TLS 憑證檢查均通過。

## 管理連線風險

七天內的 SSH 成功登入只看到 HP 和開發機的金鑰。擴大至三十天後，另見一筆 12 月 9 日 21 時 39 分來自其他區網位址的管理密碼登入，無法從歷史 IP 推定裝置或操作者。記錄中沒有辨識出公網登入，這項觀察不能排除轉發、來源位址轉換或日誌缺漏。原始紀錄與私有位址清單不存入專案。

三台機器的使用中位址都由 DHCP 配發，未證實有保留位址。來源 IP 可能變動或被其他裝置重用。套用前應核對各管理裝置、位址穩定性及主機端備援登入，保留 SSH 金鑰驗證與 Projects 的雙向 TLS。不要由一次登入紀錄自動擴大放行範圍。

## 允許清單

範圍限 CJScope 上的 UFW。保留既有 IPv4 及 IPv6 預設入站拒絕、出站允許、轉送拒絕，保留系統的回環、已建立連線、DHCP、必要 ICMP 與 IPv6 鄰居探索規則。針對已核對的入站介面和單一來源放行下列新連線。回環的 LaTeX、ArchDuel 及私網資料庫都不新增規則。

| 來源 | SSH 22/TCP | Projects 18846/TCP |
|---|---|---|
| HP | 允許，支援轉發及監控 | 允許，仍須通過雙向 TLS |
| 指定管理裝置 | 允許 | 拒絕 |
| 未確認的來源，包含新取得的 IPv6 位址 | 拒絕 | 拒絕 |

## 隔離驗證

開發機以 KVM 啟動 [Ubuntu 26.04 官方映像](https://cloud-images.ubuntu.com/releases/26.04/release/)，已驗證簽章及映像 SHA-256 `3deac6366b7ab3a2f0c60e96292362ec707ea245c8a5d3cbdff02f5afaa6f1c0`。未接實體網路。使用拋棄式磁碟、測試帳號與臨時金鑰，在虛擬機內以兩個網路命名空間及合成來源分別模擬 HP、開發機及未列入的第三個來源。使用真實 UFW、核心封包過濾、systemd 與 OpenSSH。網站使用合成 TCP 回應，未在虛擬機內複製正式資料。UFW、iptables、nftables 和 OpenSSH 套件與實機相同。測試核心 7.0.0-48 與 systemd 259.9，實機為 7.0.0-43 與 259.5。

[完整測試輸出](evidence/v1/cjscope-firewall-lab.txt)只收錄虛擬機的測試標記。主要結果如下。

| 階段 | 觀測 |
|---|---|
| 未啟用 | 九項基準連線通過。不加規則時，第三來源仍可連 SSH，證實測試能辨識放行差異 |
| 套用候選 | 十一項連線檢查全數符合。HP 和開發機均可新登入，原 SSH 工作階段保持有效。HP 以 SSH 轉發至兩個回環服務成功。其他來源及合成 IPv6 來源的 SSH 新連線被擋。Projects 僅允許 HP |
| 未確認即斷線 | 事先設好的 12 秒臨時計時器執行回復。九項基準連線再次通過，第三來源恢復登入。UFW 設定檔內容及涉及的核心參數恢復 |
| 再套用並確認 | 重做十一項檢查後取消計時器。越過原期限後 UFW 仍啟用，兩個新管理連線與拒絕測試均符合 |

兩次啟用都驗證 IPv4 出站與 IPv6 鄰居探索及回應。十二秒只適用於隔離測試。實機尚未演練位址變更、重開機或復原。測試採用不同來源來呈現位址變更後的風險，未操作 DHCP 伺服器。

**回復範圍**　UFW 啟用會修改三份檔案和四個 IPv4／IPv6 的 `accept_redirects` 設定。演練已還原檔案內容與這些數值，所有基礎鏈的政策都是 ACCEPT。停用後核心仍留六條基礎鏈與 36 條規則，與最初的空表狀態有差異。依 [UFW 框架說明](https://manpages.ubuntu.com/manpages/resolute/en/man8/ufw-framework.8.html)，`MANAGE_BUILTINS=no` 會保留部分鏈。沒有逐條證明實測殘留規則的作用。額外的精確還原與並行變更保護測試因開發機共用負載保護停止，未啟動。不能宣稱核心規則逐項還原，不能為了還原而清空共用表。

## 維運核對順序

正式套用前應取得對網路變更的明確授權，核對第三個來源與維護者的備援方式。以下是在授權範圍內的檢查順序。無須改動 SSH 驗證政策、HP、DNS、Caddy、Tunnel 或路由器。

1. 重新核對來源、服務、網路介面與現有連線。確認 UFW 仍停用，核對所有停用中的自訂規則、前後置規則、啟動腳本及核心過濾表。若與已審閱的基線不符，先評估差異。不能清空全機規則或使用 reset 來強迫符合範例。
2. 在主機受保護的位置保留原檔、權限與 UFW 會改動的核心參數。使用獨立於 SSH 工作階段的 systemd 計時器，驗證計時器已啟動及回復腳本可用，再放行必要連線並啟用。正式環境預留至少數分鐘逐項驗證。暫時計時器無法跨主機重開機保護，避免在變更期間重啟主機。
3. 舊連線保持開啟。從指定管理裝置建立新 SSH 工作階段，確認 HP 也能建立新連線，核對監測計時器在變更後有成功執行、Projects 經 Caddy 健康正常、從非 HP 來源無法直連。驗證各網站、匿名權限與 LaTeX 協作通道。不得只看一直保持連線的 SSH 轉發。
4. 任一檢查失敗或中斷，讓主機自行回復並查驗原檔案、核心參數、封包政策與新登入。全部通過才取消計時器，在原到期點後重新查驗。核對紀錄另存共用維運專案。

操作參考採用 Ubuntu 26.04 的 [UFW 遠端管理說明](https://manpages.ubuntu.com/manpages/resolute/en/man8/ufw.8.html)、[UFW 規則順序](https://manpages.ubuntu.com/manpages/resolute/en/man8/ufw-framework.8.html)與 [systemd 臨時計時器](https://manpages.ubuntu.com/manpages/resolute/en/man1/systemd-run.1.html)。
