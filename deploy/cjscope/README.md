# CJScope SX 的 LaTeX Workspace 候選設定

2026-12-20。依本專案 `coltex/docker-compose.yml`、兩份 Dockerfile、`evaluation/{lab,biber}.yml` 及 `momonong/selfhost-servers` 的 `d3046c2694780f210067019d6ad11b6a404f18fe` 服務契約準備。此目錄只負責 CJScope 的空白新站。映像建置、rootfs 封裝與傳輸、帳號密碼、跨機加密轉發、HP、Tunnel 和服務目錄另行處理。這些檔案本身不能證明部署成功。

## 範圍與權限

- 主機只在 `127.0.0.1:18690` 由 `latex-workspace.socket` 監聽。啟用後 `latex-workspace.service` 以 systemd-socket-proxyd 將連線轉至私有網路的 `127.0.0.1:3690`。不安裝容器服務，不修改 UFW、轉送或路由。
- `latex-workspace-net.service` 維持 loopback 命名空間。server、PostgreSQL、Valkey 與代理共用該網路。編譯器另用獨立網路命名空間，只允許 AF_UNIX，佇列經掛載於 /run/lwq 的 UNIX socket 連線。掛載目錄只有 Valkey 與受限 root 可存取，TeX 子程序無權使用。須檢查應用授權，並保護兩個後端的密碼。外部模型與同步服務無對外網路或憑證，另遮蔽內建 Tunnel 和 Tailscale 程式。上游 AI 選單及程式碼仍可能存在。
- 安裝器以主機 root 的固定步驟驗證、建立帳號和檔案、重讀 unit。沒有下載或執行映像內程式。三個系統帳號 `lw-server`、`lw-postgres`、`lw-valkey` 各自擁有資料目錄，沒有登入 shell。主機端 `/var/lib/latex-workspace` 與 `/etc/latex-workspace` 均為 root 0700。後者的 `*.env`、`valkey.conf`、`init.sql` 為 0600，在新站上以獨立亂數生成。不可列印檔案、環境、資料庫連線參數或未篩選日誌。
- PostgreSQL 的初始化由專屬帳號在映像內執行，只使用私有 Unix socket，採 peer 驗證。應用角色 `coltex` 僅擁有自己的資料庫，TCP 使用 SCRAM。資料庫已有內容卻缺初始化標記、已開站卻缺叢集、主版本異常都要停下查明。不可刪資料重試。
- 唯有受信任的 tini 和 compiler worker 使用受限 root。僅允許切 UID/GID、調整檔案歸屬與權限、讀取來源及清理子程序所需的六個 capabilities。每份專案由 worker 切到其專屬 UID，子程序不繼承佇列密碼。專案來源唯讀，輸出與 `/work` 可寫。後者須能執行 Biber 私有 PAR 快取。共用 PAR 被空白唯讀掛載遮蔽，`/tmp` 為 noexec tmpfs。上限為 2 個 CPU、3 GiB、512 個工作執行緒或程序、編譯並行 1、編譯逾時 90 秒。這些限制沒有設定磁碟配額。監控快取與空間用量，備份時包含資料庫、應用資料與實例秘密，保護佇列及設定。
- 四個映像的輸出預設導向 null，避免把設定、密碼或文件殘片寫入主機日誌。診斷先查 unit 狀態、退出碼和私有端點。需要更詳細日誌時另做限定且經授權的診斷。

## 安裝前

1. 核對授權、預期的主機名稱、x86_64、Ubuntu 26.04.1、systemd 259、namespace、cgroup v2、RAM、磁碟、既有服務、UFW、ip_forward 與主機連接埠現況。沒有本專案舊站、同名帳號、unit 或資料路徑才可繼續。
2. 由管理端固定候選來源、版本和完整性清單，驗證來源、傳輸及解壓後的內容。以 root 執行前須獨立核對安裝器與 unit，本機權限檢查無法保證來源可信。拒絕超出指定目錄的封裝路徑與不安全連結。避免對外來映像作遞迴 chown 或執行其中的安裝程式。
3. 主機 `/opt/latex-workspace` 須為 root:root 0700。其下的 `cjscope/` 放本目錄經核對的 `install.py`、`init-db.sh` 和八個 unit，root:root 0644。`rootfs/{server,compiler,postgres,valkey}/` 各用獨立可信映像，映像根目錄 root:root 0755。使用 server 的 production 建置、compiler 的 standard 建置、PostgreSQL 18 Alpine 及 Valkey 9 Alpine。若以之前建好的 v0.0.6 編譯器檔案系統為基底，須將本版 worker.ts 安裝至 /app/services/compiler/src/worker.ts，先核對除 worker.ts 外的執行來源未變。另在 compiler 提供核對過的 `/usr/local/bin/tini`。檢查動態連結器與執行權限，主機 `/var/lib` 需允許執行。
4. `/usr/bin/python3 -I deploy/cjscope/install.py --check` 可在開發機檢查 shell 語法與 unit 依賴。systemd-analyze 以隔離的暫存根目錄和空白命令檔核對 unit 語法，避免把映像程式放到主機 PATH。本機 systemd 255 的語法檢查排除不支援的 `PrivatePIDs`，另查每個單元均已宣告。安裝時強制 systemd 259 檢查完整候選，並分開核對實際執行檔。這不測試執行中的掛載、命名空間或應用。

## 首次啟動及驗證

由操作員依已核對的主機清單設定 `LW_EXPECTED_HOST` 及 `LW_OPERATOR`（一般維護帳號）。安裝器只接受與指定名稱相符的目標，不會自動使用執行主機的名稱。既有站點不可重新安裝。

只有在對應主機操作獲授權後，才由受信任的管理通道執行固定安裝器。

```sh
/usr/bin/python3 -I /opt/latex-workspace/cjscope/install.py
```

此步驟不啟動或啟用服務。首次只啟動 `latex-workspace-server.service` 及其相依單元。查看選定的 MainPID、ActiveState、Result、NRestarts，避免輸出完整程序參數。確認尚無主機入口，將服務的 `/proc/PID/ns/net` 與主機 PID 1 比較，除編譯器外應與 net 單元相同、與主機不同。編譯器另有獨立命名空間。核對每個映像的 PID 命名空間均與主機不同，私有網路只有 lo，沒有對外路由。若隔離不成立就停止，勿開站。

以 net 單元的 MainPID 進入其網路空間，只對 `127.0.0.1:3690/api/setup` 操作。由已授權的管理流程建立首位管理員，密碼不進指令參數或日誌。核對 `needsSetup=false`、語系、登入及匿名拒絕後，才在主機以 root 建立 `/etc/latex-workspace/ready` 空檔，模式 0600。啟動 `latex-workspace.target`，先不啟用開機自動啟動。

再查 compiler 的 MainPID 為私有 PID 1 的 tini，子程序 UID、capabilities、NoNewPrivileges、唯讀掛載及資源限制生效。若核心忽略隔離或程式無法切換 UID，立即停用。用合成資料實測編譯、Biber、PDF、WebSocket 與權限，確認入口只綁指定 loopback、代理加入相同私網、既有服務與防火牆無變。確認成功且在授權內才啟用 target 的開機自動啟動。跨主機連線、外部 HTTPS、瀏覽器與實機驗收另記。

## 停止與回復

先由入口負責者關閉或退回本應用的上游轉發。確認沒有進行中的寫入，僅停用本 target、socket 和相關服務。target 未成功啟動時也逐一查核這些專用單元。確認 loopback listener 消失、私有程序結束、其他服務仍正常。保留站台資料、帳號、秘密、封裝、單元與收據，以供核對及另行授權的復原。中途失敗先核對已完成的固定步驟，切勿重跑初裝器、刪除標記或套用空站資料。移除單元、帳號或資料及還原舊站都需另行決策。

## CJScope 259 的專案身分實測

2026-12-20 在此機器上，明寫 `User=root` 時，安全上限為 `eb`，但 tini 與 Node 的有效權能為 `6b`，少了切換 UID 所需的 CAP_SETUID，首個合成編譯回報 spawn EPERM。獨立測試單元重現了差異。現行單元沿用 systemd 系統服務預設身分，只保留列明的六項上限，不增加 ambient capabilities。維持 NoNewPrivileges。啟動後要核對兩層。tini 與 worker 的有效權能為 `eb`，實際 TeX 子程序的有效權能為零、使用各專案獨立 UID。僅確認主程序能跑，無法證明這些條件成立。
