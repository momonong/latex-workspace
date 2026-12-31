# 重現 ColTex v0.0.6 評估

此目錄只含測試程式和兩個 Compose 覆寫檔。[觀測結果](../docs/coltex-evaluation.md)包含失敗案例。只用於新的本機實驗環境，請勿指向既有資料或正式服務。測試會建立帳號、專案及版本，調整測試成員權限並在合成專案還原檔案。

## 準備

從本 repo 根目錄使用 Bash。需 Docker Compose 支援 `!override` 和 `!reset`、Node、Playwright 1.62.1 與對應 Chromium、zip、unzip、Poppler、curl、OpenSSL、Python 3 標準庫。開發機沿用已有 Playwright，外部安裝時可將 `NODE_PATH` 指到其 `node_modules`。毋須安裝主機端 TeX Live。

```bash
set -eu
root="$PWD"
lab="$(mktemp -d)"
export LW_LAB="$lab/results"
export COMPOSE_PROJECT_NAME="lw-$(basename "$lab" | tr -cd '0-9a-z' | tail -c 9)"
test -z "$(docker ps -a -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")"
test -z "$(docker volume ls -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")"
test -z "$(docker network ls -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")"
test -z "$(ss -Hltn 'sport = :23690')"
(umask 022; git clone --single-branch --depth 1 --branch v0.0.6 https://github.com/coltexeditor/coltex.git "$lab/src")
test "$(git -C "$lab/src" rev-parse HEAD)" = 15c85de82da08d469a812383c477a7d08400d23c
umask 077
printf 'POSTGRES_PASSWORD=%s\nVALKEY_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > "$lab/lab.env"
export COLTEX_IMAGES="$COMPOSE_PROJECT_NAME" COLTEX_IMAGE_TAG=fromsource COLTEX_EDITION=standard
export COLTEX_UID=1000 COLTEX_GID=1000 COMPILE_CONCURRENCY=1 COMPILE_TIMEOUT=90 COMPILER_MEMORY=3g
export COLTEX_BIND=127.0.0.1 COLTEX_PORT=23690 STORAGE=local
unset POSTGRES_PASSWORD VALKEY_PASSWORD COLTEX_DOMAIN COLTEX_URL TRUSTED_ORIGINS TRUST_PROXY
unset S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_ENDPOINT S3_BUCKET S3_REGION S3_PREFIX S3_PATH_STYLE
unset COLTEX_LANG COLTEX_HUB_MIRROR COMPOSE_PROFILES TS_HOSTNAME
base_compose=(docker compose -p "$COMPOSE_PROJECT_NAME" --env-file "$lab/lab.env" -f "$lab/src/docker-compose.yml" -f "$root/evaluation/lab.yml")
stock_lab() { "${base_compose[@]}" "$@"; }
private_lab() { "${base_compose[@]}" -f "$root/evaluation/biber.yml" "$@"; }
stock_lab config --images
stock_lab pull postgres valkey
stock_lab build server compiler
stock_lab run --rm -T --no-deps --user 0:0 --entrypoint sh server -ec \
  'chown 1000:1000 /data /data/projects /data/outputs; chmod 700 /data /data/projects; chmod 711 /data/outputs'
stock_lab up -d --no-build --pull never server postgres valkey compiler loopback
stock_lab ps
curl --retry 15 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:23690/api/setup
```

應只有轉送器發布 `127.0.0.1:23690`，且 `needsSetup` 應為 true。兩個應用映像均使用公開原始碼。轉送器共用 server 映像，只做固定目標 TCP 轉送。資料面和 worker 使用 Docker internal 網路，覆寫檔不掛宿主機資料。不輸出展開環境的 Compose config，避免把隨機測試憑證寫入日誌。第一次啟動由 lab.cjs 建立五個測試身分。臨時瀏覽器登入狀態只放在 repo 外的 0700 目錄，重跑使用同一個 `LW_LAB`。

## 公開樣本

```bash
curl -fsSL https://raw.githubusercontent.com/overleaf/overleaf/e039ad26c5bf5422eb57b89fc7e57c75055e631d/services/web/test/acceptance/files/test_project.zip -o "$lab/overleaf.zip"
curl -fsSL https://www.overleaf.com/latex/templates/ieee-bare-demo-template-for-conferences/ypypvwjmvtdf -o "$lab/bare.html"
python3 - "$lab" <<'PY'
from pathlib import Path
import sys, html, re
lab = Path(sys.argv[1])
source = re.findall('<pre><code>(.*?)</code>', (lab/'bare.html').read_text(), re.S)[0]
(lab/'bare.tex').write_text(html.unescape(source))
PY
sha256sum "$lab/overleaf.zip" "$lab/bare.tex"
```

比對[雜湊](../docs/evidence/environment.txt)。兩支匯入程式也會檢查固定雜湊。範本頁若更改，先重新審核樣本。下載內容只在隔離環境使用。

## 測試順序

先跑原版。下列 `engines` 和 `builds` 在原版遇到 Biber 缺失會記錄失敗並回傳 1。逐支閱讀錯誤和 JSON，不可將其他例外當成預期失敗。

```bash
node evaluation/import.cjs "$lab/bare.tex"
stock_engines=0
stock_builds=0
node evaluation/engines.cjs stock || stock_engines=$?
node evaluation/builds.cjs "$lab/overleaf.zip" || stock_builds=$?
printf 'engines exit=%s, builds exit=%s\n' "$stock_engines" "$stock_builds"
node - "$LW_LAB" <<'JS'
const assert = require('node:assert/strict')
const results = process.argv[2]
const engines = require(results + '/stock.json')
const builds = require(results + '/builds.json').compiles
assert.equal(engines.length, 4)
assert.equal(builds.length, 12)
assert.deepEqual(engines.filter(x => !x.complete).map(x => x.name), ['stock-pdflatex-biber', 'stock-lualatex-biber'])
assert.deepEqual(builds.filter(x => x.status !== 'success' || !x.pages || x.unknownRefs || x.unresolved).map(x => x.name), ['luatex'])
JS
```

上面最後一段只用於核對這個版本的失敗組合。若輸出不同，先保留結果並檢查原因。原次取證時引擎和模板分兩輪跑，分別保存在 `compiles.json` 的 `builds` 與 `templates`。重跑腳本已合併這兩輪，並把加長摘要的對照納入兩種設定。另開命令時沿用上述變數與函式。切換到私有快取後確認 worker 已啟動，再跑對照組。

```bash
private_lab up -d --no-deps --no-build --pull never compiler
private_lab logs --tail 5 compiler
node evaluation/engines.cjs private
node evaluation/builds.cjs "$lab/overleaf.zip" private
node evaluation/anchors.cjs
node evaluation/layout.cjs
node evaluation/review.cjs
node evaluation/sync.cjs
private_lab stop -t 12
private_lab up -d --force-recreate --no-build --pull never server postgres valkey compiler loopback
curl --retry 15 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:23690/api/setup
node evaluation/sync.cjs after
```

`review` 先留下已解決的討論與一筆作者版本，`sync` 在另一份稿留下未決修訂。`sync after` 重開四個頁面，比對內容、測拒絕和降權，再移除該專案的測試 Editor。這個步驟會改動測試狀態，重跑請先跑新的 `sync`。`anchors` 檢查一般引文移動和刪除、自訂命令被改及撤回後的編譯。`layout` 的窄螢幕落差與 `review` 的未決文字輸出會記在 JSON，程式完成不表示產品通過。

重疊修改的反例另跑 `node evaluation/conflict.cjs`。核對 `conflict.json` 中 `beforeWithdraw`、`afterWithdraw`、`editorTextRetained`、`restoredText` 和 `restoredChanges`。本版測得跨作者內容消失且提案無法隨版本還原，故設退出碼 1。若選字斷言失敗或無完整結果，不能據以推論產品行為。測試以瀏覽器滑鼠及鍵盤選字，已排除刪除標記中的非原文字元。若字型或視窗不同，應先檢查實際選取內容。

另測 1 秒時限，前後僅替換實驗 worker，無論結果均恢復 90 秒。

```bash
COMPILE_TIMEOUT=1 private_lab up -d --no-deps --no-build --pull never compiler
private_lab exec -T compiler printenv COMPILE_TIMEOUT
sleep 4
rc=0
node evaluation/limit.cjs || rc=$?
private_lab up -d --no-deps --no-build --pull never compiler
private_lab exec -T compiler printenv COMPILE_TIMEOUT
test "$rc" = 0
```

## 取證與解讀

- 每支測試程式在 `LW_LAB` 寫入結果。引擎測試依日誌、引用文字與文獻列表判斷。核對 `*.log`、`*.blg`、`*.txt`、`*.pdf` 及截圖，另用 `pdftoppm` 渲染頁面和 `pdfimages -list` 核對嵌圖。測試失敗的 PDF 也可能有一頁。重跑會更新同名結果，保留不同輪次前先另存非登入資料。
- `inventory.cjs` 在 server、compiler 容器用 `private_lab exec -T server node - < evaluation/inventory.cjs` 等命令列出各自實裝套件。web 建置階段以相同 Dockerfile 的 `web` 階段執行此腳本，將 JSON 單獨輸出。清單只涵蓋該階段 pnpm 虛擬存放區。
- 上游測試在無網路且未掛資料卷的同版映像執行。使用 `docker run --rm --network none --read-only --tmpfs /tmp --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --cpus 2 --memory 1700m -e HOME=/tmp`，後接 server 映像和 `node --test /app/packages/review/test/review.test.ts`，或 compiler 映像和 `sh -c 'node --test --test-concurrency=1 test/*.test.ts'`。
- 量測範圍為私有快取的 `builds.cjs`。於四個容器的 `/sys/fs/cgroup` 每約 250 ms 讀 `cpu.stat` 的 usage_usec、`memory.current`、`memory.stat` 的 anon 及 `pids.current`。以 CPU 微秒差除以間隔微秒取得等效核心數，開始與結束的差計總 CPU 時間。採樣峰值不等於核心記錄的瞬間峰值。
- 收尾先確認 `private_lab ps` 和該專案標籤只涵蓋本輪測試，保存非秘密收據。這些專用卷全為可丟棄的合成資料時，使用 `private_lab down --volumes --timeout 12` 回收該組測試環境。另移除本次的 `lab.env` 及五個隱藏的工作階段檔，不需全域清理 Docker。

## 重現 LaTeX Workspace 第一版

前文保留上游原版重現流程。驗證衍生版時請另起空白實驗，不共用舊卷、連接埠或登入狀態。準備段沿用全新的 `lab`、`LW_LAB`、隨機帳密、驗收工具與環境變數，省略上游 clone 及 SHA-1 斷言，在定義 `base_compose` 和執行 pull、build 前改用已核對的本機原始碼。開發機實測為 Node 24.24.0、pnpm 11.26.0、Playwright 1.62.1 及 Chromium 151。確認沒有未授權檔案混入建置目錄。

```bash
scripts/source.sh
base_compose=(docker compose -p "$COMPOSE_PROJECT_NAME" --env-file "$lab/lab.env" -f "$root/coltex/docker-compose.yml" -f "$root/evaluation/lab.yml")
workspace_lab() { "${base_compose[@]}" -f "$root/evaluation/biber.yml" "$@"; }
workspace_lab config --images
workspace_lab pull postgres valkey
workspace_lab build server compiler
workspace_lab run --rm -T --no-deps --user 0:0 --entrypoint sh server -ec \
  'chown 1000:1000 /data /data/projects /data/outputs; chmod 700 /data /data/projects; chmod 711 /data/outputs'
workspace_lab up -d --no-build --pull never server postgres valkey compiler loopback
curl --retry 15 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:23690/api/setup
curl -fsS http://127.0.0.1:23690/workspace-source.tar.gz | cmp - coltex/apps/web/public/workspace-source.tar.gz
node coltex/apps/server/test/proof.test.ts
node evaluation/workspace.cjs
node evaluation/workspace-invite.cjs
node evaluation/workspace-ui.cjs
node evaluation/workspace-sync.cjs
workspace_lab restart server compiler
curl --retry 15 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:23690/api/health
node evaluation/workspace-sync.cjs restore
```

再用「公開樣本」段的兩個固定檔案執行下列檢查。測試僅處理合成資料和公開範本。這組測試不操作正式服務。

```bash
node evaluation/engines.cjs private
node evaluation/builds.cjs "$lab/overleaf.zip" private
node evaluation/import.cjs "$lab/bare.tex" workspace
```

需要依指定版本逐位元組核對現役原始碼封裝時，使用服務對應的應用提交。後續純文件提交仍會改變 Git archive 的提交時間及識別碼。

```bash
git archive --format=tar --prefix=latex-workspace/ b7b5f69 -- coltex scripts deploy/cjscope WORKSPACE.md | gzip -n | sha256sum
```

檢查[本版收據](../docs/evidence/v1)後按上文的收尾原則只回收本輪實驗。這裡的函式是 `workspace_lab`。上游允許 Reviewer 存取草稿時的舊腳本，不適用於本版審閱權限。

## 2026-12-21 帳號與訪客驗收

使用同版本編譯器及依賴，僅在新的本機 Compose 專案操作。先在目前工作區建置網頁，設定 `COLTEX_URL=http://127.0.0.1:23690` 及全新的合成密碼，並確認回環埠可用。用本機 `coltex/docker-compose.yml` 為第一檔，依序疊加 `evaluation/lab.yml`、`evaluation/biber.yml` 和 `evaluation/guest.yml`。這會唯讀掛載目前的前後端、共用型別和遷移檔。不要掛載正式資料或接外部網路。依前文初始化新 volume 權限。確認沒有同名專案或舊的測試工作階段。

在私有的 `LW_LAB` 目錄中，依序執行 `node evaluation/guest-review.cjs`、`node evaluation/workspace-invite.cjs` 和 `node evaluation/workspace.cjs`。第一支會額外建立無信箱作者，檢查登入、邀請、真實編譯、領取、摘要、訪客權限和撤銷。其他兩支驗證正式帳號邀請與既有審閱流程。測試完成只停止和清除本次隔離環境。勿保留或發佈工作階段檔案。

伺服器測試須提供專用的暫時 PostgreSQL 環境和獨立 `TEST_DB`，既有 helper 會刪除並重建該測試庫。從 `coltex/apps/server` 依序執行以下測試，網頁測試從 `coltex/apps/web` 執行。共用開發主機的重型工作一律先經負載閘門。

```bash
node --test --test-concurrency=1 test/guest-reviews.test.ts test/proof.test.ts test/username.test.ts test/sign-ins.test.ts test/invite-links.test.ts test/auth.test.ts test/admin.test.ts test/groups.test.ts test/templates.test.ts test/security-headers.test.ts
COLTEX_URL=https://latex-review.example.invalid node --test --test-concurrency=1 test/guest-reviews.test.ts
cd ../web
node --test --test-isolation=none --test-reporter=spec test/change-summary.test.ts
```

## 2026-12-23 可編輯版本

依上方帳號與訪客驗收流程，使用新建的本機測試庫、全新私有 `LW_LAB` 和相同的 Compose 疊加設定，載入這次的前端建置、後端、共享型別和資料庫遷移。不要使用既有的服務或研究資料。Chromium 腳本需有 Playwright、`pdftotext` 與真實的編譯容器。每輪使用全新帳號與磁碟區，腳本會核對清單只有一個專案入口。

```sh
# 從倉庫根目錄執行，已事先隔離 TEST_DB 與其他資料庫環境
(cd coltex/apps/server && node --test --test-concurrency=1 test/drafts.test.ts test/project-list.test.ts test/proof.test.ts test/guest-reviews.test.ts)
(cd coltex/apps/web && node --test --test-isolation=none test/drafts.test.ts test/change-summary.test.ts)
node evaluation/draft-versions.cjs
```

腳本以五個帳號檢查權限，分別在擁有者及編輯者的 Chromium 操作，切斷編輯者的協作 WebSocket，再重新連線。比較原始碼、兩次編譯的 PDF 文字及先前送審 PDF 的摘要。輸出只挑選 `draft-versions.json` 與檢查過的合成畫面。不要上傳工作階段檔案。驗收完畢後只回收本次建立的實驗環境。

## 版本比較

使用上述隔離環境、全新資料卷及目前的前端建置，確認 `LW_LAB` 指向儲存庫外的私有空目錄。使用本機 Playwright、Chromium 與 `pdftotext`，必要時指定 `CHROME_PATH`。確認尚未完成初始設定後執行下列命令。

```bash
COLTEX_URL=http://127.0.0.1:23690 LW_FRESH_LAB=yes node evaluation/draft-comparison.cjs
```

合成資料包含一位擁有者、一位僅能編輯兩版的成員及三份不同的幾何講義。檢查四種寬度、繁中與英文、取消與過期比對、逐段採用與即時同步、來源位元不變、引用缺漏與重複、三份實際 PDF 內容與縮放，以及編譯失敗和採用後舊預覽的處理。只在隔離環境執行，測完回收該實驗。後端另有 `paragraphs.test.ts`、`draft-comparison.test.ts`，前端有 `draft-comparison.test.ts`。

## 個人 AI 連線

沿用上方新建的隔離環境流程，每輪使用未初始化的測試資料，切勿將腳本指向既有網站、正式帳號或資料卷。需要 Node 24、Chromium、Playwright、OpenSSL、pdftotext、已安裝的 Codex CLI 及凍結鎖檔安裝的 MCP SDK。共用主機的建置、測試及瀏覽器驗證須依主機指南序列執行。

1. 以空白測試資料庫在 `coltex/apps/server` 執行 `node --test --test-concurrency=1 test/agent-*.test.ts test/{workspace-writing,workspace-limits,auth,username,notifications,templates,groups,guest-reviews,drafts,proof}.test.ts`。使用 Bash 展開大括號。另在前後端各執行 TypeScript 檢查，在 `coltex/apps/web` 執行介面翻譯檢查、`node --test --test-concurrency=1 test/*.test.ts` 和正式前端建置。
2. 確認回環 23690 與 23691 皆未占用。使用新 Compose 專案，依序套用 `coltex/docker-compose.yml`、`evaluation/lab.yml`、`evaluation/biber.yml`、`evaluation/guest.yml`。啟動前設定 `COLTEX_URL=https://127.0.0.1:23691`、`COLTEX_LANG=zh-TW` 及測試專用隨機密碼，確認伺服器使用這一輪的前端和遷移。23690 只接受本機 HTTP。腳本暫時在 23691 終止 TLS，轉送 HTTP 與 WebSocket，於隔離環境建立第一個測試帳號。
3. 在 repo 根目錄，確認只有本輪全新測試站使用 23690，並已指定 Playwright 可用的 NODE_PATH 和 CHROME_PATH。執行以下腳本。暫存家目錄內的 CLI 只登入本機 MCP，不提供模型金鑰，不觸發推論。保留截圖在新的私人測試目錄。完成後只停止並移除這個測試專案的容器和資料卷。

```bash
export LW_LAB="$(mktemp -d /tmp/lw-mcp.XXXXXXXX)"
export CODEX_EXE="$(command -v codex)"
LW_FRESH_LAB=yes node evaluation/agent-connections.cjs
```

驗收範圍包括 SDK 握手及清單、Codex CLI 授權、共用開關、任務複製和鍵盤啟動時的同機預填網址、未授權拒絕、原稿保留、分版、套用內建與已授權專案範本、編譯和 PDF 文字核對、雙向定位、私人下載、建議套用與撤銷。此腳本攔截外部程式連結，不啟動桌面程式。Claude Code CLI 的獨立補驗另記於功能文件。詳見[功能與限制](../docs/agent-connections.md)。

### 桌面任務與行動版

沿用新的空白本機 Compose 實驗站、`guest.yml`、新建的私有 `LW_LAB`、`CHROME_PATH` 與 `COLTEX_URL=http://127.0.0.1:23690`，以遷移 0049 和目前的網頁建置執行。需要 Node.js 22 以上、Playwright、Codex CLI 和 `LW_CLAUDE` 指向官方 Claude Code 執行檔。請先核對下載來源。套用所在主機的重型工作規則。

- `node evaluation/desktop-providers.cjs` 用獨立的暫存目錄和固定合成片語檢查兩套 CLI 的回應格式，回環模型端在 `desktop-cli.cjs`。
- `LW_FRESH_LAB=yes node evaluation/desktop-tasks.cjs` 僅能在尚未初始化的本機測試站執行。透過觸控瀏覽器配對、送出、取消、兩個工具回環並行、實際編譯、站內通知、檢查選取檔案與逐段採用、撤銷及鍵盤關閉。私密暫存目錄內有測試配對資料，不得公開。
- `LW_ONE_CODEX_TASK=yes` 會改成送一件合成文字給真實訂閱。只在帳戶所有人另行授權、已確認自動加值關閉、接受消耗方案用量並核實執行環境後才設定。結果不明時先查新版本及任務狀態，不重送。一般回歸測試請保持未設定。
