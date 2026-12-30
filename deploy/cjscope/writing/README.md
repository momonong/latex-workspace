# 選用的 GPT 寫作轉接服務

一般安裝不啟動此功能。未掛載時，使用者仍可整理及複製指令。原 ColTex AI、自訂代理、工具、模型切換及付費備援均未開放。這是獨立於共用 Quota 的短期試用，不能借用其他專案金鑰。

## 核對帳務

- 僅限操作員剛核對的純贈額 API 組織，無付款方案、付款方式、自動儲值或已購餘額。檢查單筆有效贈額、過期日和同組織其他用量，至少 US$150 贈額才可啟動。每次核實最多有效 48 小時，至少提前一天截止。無自動續期。
- 專案專用受限金鑰只選 Responses 的 Write 權限，期限最長兩天，強制月上限 US$100。另有不跨月重置的全站 US$100 上限及個人上限。其他專案可以耗用同一組織的贈額。這些限額不會替使用者保留 OpenAI 餘額。
- [官方贈額規則](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)規定贈額用完後會接續使用已購額度。[官方硬上限](https://developers.openai.com/api/docs/guides/spend-limits)存在執行延遲。這裡核對的是短期帳務快照，無即時供應商帳戶變動通知。若將新增付款、儲值、變更方案或發現查核條件失效，先停用下方兩個專用單元並撤銷該金鑰。
- 僅透過主機受保護的配置通道建立 /etc/latex-workspace/writing.key，root 專用 0600 JSON，不得放入專案、環境範本、日誌或指令參數。包含專用 key、project、plan 為 free_trial、paymentMethod 與 autoRecharge 均為 false、purchasedCents 為 0、freeCents 及整數秒的 checked、stop、expiry（UTC Unix 時間，依當次查核填入）。保護備份。更換設定後重啟轉接服務以重載 systemd credential。

## 安裝與停止

在已驗證的 CJScope 環境以 root 安裝 relay.py 到 /usr/local/lib/latex-workspace-gpt/，兩個同名單元至 /etc/systemd/system/，30-writing.conf 至 latex-workspace-server.service.d/。檔案 root 擁有且不可由群組或其他人寫入。先驗證單元、重讀 systemd、啟動私有 socket，再於授權的維護時段重啟網站以取得唯讀掛載。確認只允許 lw-server，編譯器不可見、網站無一般網際網路連線。不可開公開入口。無須手動啟用開機服務，網站透過 Wants 拉起 socket。

立即停送可執行下列命令。停用期間勿重送在途請求。永久停用需同時撤銷專用金鑰，於維護時段移除網站對此 socket 的依賴。

```sh
systemctl stop latex-workspace-gpt.socket latex-workspace-gpt.service
```

## 計費與隱私

- 僅向 api.openai.com 的 Responses API 傳送固定寫作規則、當次指令與文字，自動儲存關閉。store=false 無法排除供應商依法或為濫用防護保留資料。操作員不可輸出服務憑證、請求或回應內容。
- [GPT-5.4 mini 標準費率](https://developers.openai.com/api/docs/models/gpt-5.4-mini)每百萬輸入及輸出 token 分別 US$0.75 及 US$4.50。保守地將快取一律當普通輸入，採微美元向上取整。每次先留 US$0.10，最多 50,000 UTF-8 位元組加固定指令，輸出含推理最多 4,096 token。驗證時輸入上界 64,000 token，合計至多 US$0.066432。價格、模型或請求格式調整前須重新驗算。
- PostgreSQL 交易先核對帳號、角色、專案同意和個人及全站上限。獨立轉接程序另以 StateDirectory 內 budget.sqlite 記錄 UUID、預留與結算，不保存內容。兩層均先持久化才送出，異常不重試。不確定的費用仍占額度，轉接層有未明帳目會拒絕後續請求。明確的速率拒絕保留當筆預留但不凍結其他請求。需按 UUID 和供應商證據人工核對，不可清空帳本或用新 UUID 重送。復原須保護並核對兩份帳本，若資料不一致保持停用。

在本目錄用 `python3 -B -m unittest` 做合成驗證，不會連供應商。
