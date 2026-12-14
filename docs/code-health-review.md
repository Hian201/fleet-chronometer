# fleet-chronometer 程式碼健檢與修正計畫

**健檢日期：2026-12-14**  
**專案版本：`1.1.1.4`**  
**檢查基準：Git commit `a0b9d44`**

本文件列出 16 項健檢發現、評級與修正計畫，依據為上述版本的程式碼、測試、`AGENTS.md`、`docs/engineering/` 與 `.agents/rules/ponytail.md`。第五節的批次已全部完成，各批次的完成日期與 commit 記在該節；M-06 依 §4.3 不施作。

**查核範圍**　下列項目已在離線環境重現：快照倒退、未完成事件被列入裁剪計畫、大型陣列驗證失敗、字串請求內容殘留敏感欄位、日期相依測試失敗。2026-12-14 全套測試共 3144 個，只有 L-01 的 1 個失敗。裁剪模擬只計算候選清單，敏感欄位測試使用虛構值。沒有證據顯示實際玩家資料已遭刪除，或憑證已外洩。其餘競態與修法影響依程式路徑推論，以第六節的案例驗收。

---

## 一、總表

| 編號 | 議題 | 評級 | 批次 | 處置 |
|---|---|---|---|---|
| `L-01` | 改修日程測試依賴執行當天的日本星期，週一至週四失敗 | 🟠 卡住 `npm run check` | 0 | 測試固定傳 `day: 'all'` 與固定時間戳，並斷言按鈕存在 |
| `M-01` | `containsApiToken` 的 `stack.push(...current)` 遇大型陣列爆堆疊 | 🟠 中 | 0 | 改為逐一推入 |
| `H-01` | 啟動復原失敗後，新收到的原始事件在入庫前遺失 | 🔴 高 | 1 | 先保存再處理；只有保存失敗才回報 bridge 重試（§2.1） |
| `H-02` | 一般事件處理失敗後，較新事件超前完成，復原時快照倒退 | 🔴 高 | 1 | 每次收件都依 ID 排空 `pending`，失敗即停（§2.1） |
| `H-03` | 事件裁剪未排除 `pending` 與 `processing` | 🔴 高 | 1 | 入口拒絕缺 `captureId` 的訊息；裁剪保護未完成列（§2.5） |
| `H-04` | 字串請求內容不是表單格式時，敏感欄位清理失效 | 🟠 中 | 2 | 鍵名含 JSON 字元或原文以 `{`、`[` 開頭時捨棄請求內容 |
| `M-02` | 重播裁剪確認的數量與實際刪除集合可能不同 | 🟡 低 | 2 | 刪除前核對主鍵集合，出現未確認候選就中止 |
| `M-03` | 資料夾備份的權限錯誤未捕捉，`viewer.html` 失敗被誤報成備份失敗 | 🟡 低 | 2 | 補錯誤處理，分開回報兩個檔案 |
| `M-04` | 還原已提交但畫面重載失敗時，誤報匯入失敗 | 🟠 中 | 2 | 分開判斷資料提交與畫面重載 |
| `M-05` | 活動配船板快速切換海域時，共用閉包變數交錯寫入 | 🟠 中 | 2 | 世代 token，跨 `await` 後核對再寫入 |
| `M-07` | `markLatestBossCleared()` 全表掃描 `sorties` | 🟡 低 | 3 | 改用既有 `ts` 索引 |
| `M-08` | `alarms.onAlarm` 的非同步工作沒有 `.catch()` | 🟡 低 | 3 | 補 `.catch()`；不改「寧可漏發也不重發」 |
| `L-02` | 每次回港讀取整張入手紀錄表 | 🟡 低 | 3 選做 | 改為只留港內艦與艦線第一筆，表不再增長（§4.1） |
| `L-03` | 重播保留統計反覆載入三張完整表 | 🟡 低 | 2 | 與 M-02 一起處理：合併重複查詢 |
| `M-06` | 截圖等訊息未核對呼叫來源 | ⚪ 不施作 | — | 見 §4.3 |
| `L-04` | `state.ts`、`panel/main.ts` 行數過長，常改的區塊與穩定區塊混在一起 | 🟡 低 | 4 | 已拆分（§4.2） |

---

## 二、Batch 1 設計：事件生命週期（H-01～H-03）

H-01～H-03 是同一套狀態機的問題，必須一起修，避免各改一半產生新競態。

### 2.1 單一排空流程

**現況**　`BackgroundIngestionLifecycle.ingest()` 先 `await this.recoveryPromise` 才保存事件（`utils/background-ingestion-lifecycle.ts:61-67`）。復原失敗時，新事件還沒入庫就被拒絕。`reportIngestFailure()` 回覆 `undefined`（`entrypoints/background.ts:119-122`），而 `sendKcApiRuntimeMessageWithRetry()` 只在傳送拋錯時重試（`utils/runtime-message.ts:53-62`），所以這筆封包遺失。另一方面，`enqueue()` 會吞掉錯誤讓佇列繼續（同檔 `:72`）：事件 A 失敗退回 `pending` 後，事件 B 照樣完成。下次 SW 啟動時復原 A，A 的舊資料就會覆寫 B 寫入的快照。

**新流程**　保留共用佇列與 `ingestEvent()` 單一入口，每次收件在佇列內依序執行：

1. 保存原始事件為 `pending`（沿用 `persistIngestedEvent()`）。保存失敗時回覆 `{ error: 'persist-failed' }`。
2. 依 ID 順序處理所有帶 `captureId` 的 `pending` 事件，與 SW 啟動時的復原共用同一個函式。任一筆以可重試錯誤失敗時，該筆退回 `pending` 並停止這一輪，後面的事件留到下一次收件或下次 SW 啟動再處理。
3. 只要步驟 1 成功就回覆成功。後續處理失敗由下一輪排空負責，bridge 不重送。

bridge 收到 `persist-failed` 時視同傳送失敗，沿用同一個 envelope 重試一次，第二次失敗則記錄下來。目前 `utils/runtime-reply.ts` 會把拒絕轉成一般回覆，所以傳送端要檢查回覆內容，不能只靠例外。

**效果**　由於 A 未完成時 B 不會開始處理，副作用一律依 ID 順序執行，§2.3 列出的倒退都來自亂序，因此不需另外加單調守衛。暫時性錯誤會在下一筆封包到達時自動重試，不必等 SW 重啟。

**已知限制**　bridge 每筆封包各自送出，不會等前一筆完成（`entrypoints/bridge.content.ts:85-92`）。A 保存失敗、bridge 等待 300 ms 重試期間，若 B 先送達，A 取得的 ID 會比 B 大。保存失敗本身罕見，同一個 300 ms 內又出現同 path 封包的機率更低，因此接受這個限制，不讓 bridge 串行等待，以免拖慢每一筆封包。

### 2.2 錯誤分類（避免單筆事件卡死全系統）

如果所有錯誤都退回 `pending` 並停下排空，只要有一筆結構異常的封包每次都拋出相同例外，即時廣播、快照、資源序列與鬧鐘就會永久停擺。因此後處理的每個步驟套用同一條規則：

- **可重試**：IndexedDB 或 Dexie 的暫時性錯誤，例如 `AbortError`、`TimeoutError`、`UnknownError`、`QuotaExceededError`、`DatabaseClosedError`、`TransactionInactiveError`。整筆事件退回 `pending`，停止這一輪排空。實作時依 Dexie 錯誤名稱確定清單。
- **不可重試**：其他例外，例如資料形狀不符造成的 `TypeError`、無效鍵的 `DataError`、瀏覽器通知或鬧鐘 API 的錯誤。記錄不含憑證的診斷資訊後略過該步驟，其餘步驟照常執行，事件最後標 `done`。

既有程式已經這樣處理個別步驟，例如 `learnCondPhaseAtPort` 的 try/catch（`entrypoints/background.ts:667-671`），以及 `scheduleMissionNotice()` 遇到 NaN 鍵時直接略過。

**被略過的步驟要讓玩家看得到**　只寫進 service worker console 的話，玩家不會發現某個功能因為遊戲改版而持續失效。修法：

- 背景把被略過的步驟彙整成一筆摘要，記在 `db.meta`。摘要包含 API 路徑、步驟名稱、錯誤名稱、次數與最後發生時間，不含封包內容與請求參數。
- 面板讀取摘要後顯示簡短提示，以白話說明可能原因（例如遊戲改版或收到的內容損壞），玩家可以關閉提示。
- 這項改動影響介面，實作前先做離線預覽給開發者確認，並核對三語排版。

**與其他工具的比較**　下表依 2026-12-14 的原始碼整理：

| 工具與位置 | 出錯時跳過的範圍 | 重試 | 玩家可見 |
|---|---|---|---|
| KC3Kai 35.9.1（`src/library/objects/Request.js` 的 `process`） | 整個 API 處理函式；上傳外部資料庫的模組各自隔離 | 不重試，資料庫寫入多半沒有接錯誤 | 「API 錯誤」通知，附封包時先刪掉 `api_token` |
| ElectronicObserver（`ElectronicObserver/Observer/APIObserver.cs` 的 `LoadResponse`） | 整筆封包，單一處理佇列 | 不重試 | 錯誤報告檔 |
| KancolleSniffer（`KancolleSniffer/Main.cs` 的 `ProcessRequestMain`） | 整筆封包 | 不重試 | 依錯誤類型顯示白話說明的對話框 |
| poi（`views/env-parts/data-resolver.ts`） | 核心狀態更新包一個 try/catch，外掛透過 `game.response` 事件各自隔離 | 不重試 | 只寫 console |

四個工具都不讓壞封包擋住後續封包，這與本規則的「略過」一致。它們不重試，是因為狀態放在常駐程式的記憶體裡，失敗幾乎都是確定性的。本專案的 service worker 會被瀏覽器回收，IndexedDB 寫入也可能被中止，暫時性錯誤確實存在，所以需要重試。本專案要寫入多張資料表，無法像 poi 的狀態更新那樣整筆成功或整筆不變，因此改用逐步驟隔離，避免整筆跳過後留下做了一半的狀態。

`AGENTS.md` 硬約束 4 已依本規則修訂。`docs/engineering/capture.md` 描述的是現行行為，等 Batch 1 實作時再同步更新。

### 2.3 後處理寫入者清查

`postProcessEvent()`（`entrypoints/background.ts:510-577`）呼叫的寫入者：

| 寫入目標 | 實作 | 亂序時會倒退？ |
|---|---|---|
| `db.resources`（`utils/resource-capture.ts:163-167`） | 以 `eventId` 為主鍵 `put` | 否，每筆事件一列 |
| `db.questObserved`（`utils/quest-observed.ts:99-114`） | 以 `eventId` 為主鍵 `put` | 否 |
| `db.itemUse`（`utils/item-use-capture.ts:77-81`） | 以 `eventId` 為主鍵 `put` | 否 |
| `db.questSeen`（`utils/quest-seen.ts:64-109`） | `ts`、`eventId` 取最小／最大值 | 否，已有單調保護 |
| `db.senkaRankings`（`utils/senka-store.ts:182-247`） | 交易內比較 `ts` 與 `eventId` | 否，已有單調保護 |
| `db.meta['cond-phase']`（`utils/cond-phase-store.ts:37`） | 檢查 `throughPortTs` | 否，已有單調保護 |
| `db.snapshot`（`entrypoints/background.ts:516`） | 直接 `put` | 是 |
| `db.shipObtained`（`utils/ship-obtained.ts:23-44`） | 依空表與否決定首次建表基準 | 是 |
| `db.resourceMarks`（`utils/resource-capture.ts:169-206`） | `seen` → `clear` 狀態機 | 是 |
| `scheduleAlarms()`（`entrypoints/background.ts:632-673`） | `clearAll()` 後依母港重建 | 是 |

會倒退的四項都由 §2.1 的依序排空解決，不個別加守衛。

### 2.4 延後處理時的時間基準

依序排空之後，事件仍可能在發生後很久才處理，例如卡在可重試錯誤、或等到下次 SW 啟動。入渠開始事件目前以 `Date.now() + ndockMs` 建立鬧鐘（`entrypoints/background.ts:552-556`），延後處理會讓完成通知跟著晚報。修法：

- 改用事件自身的 `ts + ndockMs`；已過期就不排程。
- `lookupNdockTime()` 目前用 `.last()` 讀最新一筆母港封包（同檔 `:625-629`），但排空時較新的封包可能已保存。改成只讀 ID 小於本事件的最近一筆母港，寫法比照 `pruneEvents()` 的 `.and(e => e.id! < id).last()`。

之後的 `api_get_member/ndock` 與母港封包本來就會用伺服器完成時刻校正鬧鐘，因此不另外判斷同渠位的後續狀態。`condAlarmPlan()` 讀取母港之後的所有事件，取的是最新已知狀態，符合排定當前通知的用途，維持原樣。

### 2.5 裁剪保護（H-03）

`planRawEventPrune()` 只看 `id`、`path`、`KEEP_RECENT`、`wanted` 與投影游標（`utils/event-pruning.ts:37-66`），不看 `postProcessState`。面板啟動時讀取 `db.events` 不過濾處理狀態（`entrypoints/panel/main.ts:2799`），會把投影游標推進到仍為 `pending` 的事件之後，所以未完成事件可能在 start2 裁剪時被刪除。

- **入口**：`kc:api` 拒絕缺漏、非字串或全空白的 `captureId`，回覆不可重試的錯誤，不在背景補號。bridge 一律建立 UUID（`utils/runtime-message.ts`），正常流程不會觸發。拒絕的理由是：無 `captureId` 的事件不會被排空處理，存進去就永遠停在 `pending`。
- **裁剪**：逐筆讀取候選時一併帶出 `postProcessState`，計畫中排除 `pending` 與 `processing`。

| captureId | postProcessState | 處置 |
|---|---|---|
| 有 | `done` | 已投影且通過其他保護條件才裁剪 |
| 有 | `pending`、`processing` | 保護，由排空流程處理 |
| 無 | 未設定（schema v10 前的歷史列） | 維持既有規則 |
| 無 | `pending`、`processing` | 保護，不自動重跑；新訊息已在入口拒絕 |

裁剪只在 `postProcessEvent()` 內執行（`entrypoints/background.ts:529、532`），本身就在序列佇列中，兩種裁剪的 cutoff 都早於當前事件，同一 SW 內不會有其他工作同時改變範圍內的處理狀態。因此不需要把讀取與刪除包進同一個交易。`utils/event-id-borrow.ts` 同交易借號後刪除的例外維持不變。

---

## 三、Batch 2 項目細節

### H-04　字串請求內容的敏感欄位清理

`serializeAxiosRequestBody()` 對字串原樣回傳（`utils/kcsapi.ts:52`），之後 MAIN world、bridge（`entrypoints/bridge.content.ts:78`）與 background（`entrypoints/background.ts:330`）都用 `URLSearchParams` 解析。傳入 JSON 字串 `{"api_token":"FAKE"}` 時，整段被當成一個鍵，`delete('api_token')` 無效。一般物件路徑只序列化單層純量，巢狀欄位不會進入結果，不受影響。目前沒有證據顯示遊戲改用 JSON 請求，但清理失效時憑證會進入佇列、訊息與 IndexedDB，因此評為中風險。

在 `utils/kcsapi.ts` 加一個純函式，三層共用：原文去前導空白後以 `{` 或 `[` 開頭，或解析後任一鍵名含 `{`、`}`、`"`，就捨棄整份請求內容，只保留回應。不限制值的字元，以免誤捨陸航、艦隊改名等含日文與符號的合法請求。不採嚴格的識別字白名單：`samples/` 只有 18 筆請求內容，不足以證明所有 API 的鍵名都是識別字。錯誤紀錄不得含原始內容。

### M-02＋L-03　重播裁剪確認與統計

`entrypoints/overview/sections/backup.ts:275-339` 在統計尚未完成時，以及確認後等待資料庫讀取時，設定與候選都可能改變。

- 統計期間停用裁剪按鈕。確認時記下候選主鍵的 `Set<number>`，刪除前重讀並比較。出現未確認的主鍵時（即使總數相同），更新統計並中止本次刪除，提示使用者重新確認。不在同一個同步 tick 連續彈出第二次 `confirm()`，因為新數字還沒重繪。
- `ov.retPruneCancelled`（「已無可刪除的重播」）只用於空集合。
- 連續輸入時防抖，重用進行中的相同查詢。其他分頁新增或裁剪紀錄後，統計要能刷新。
- 容量估算維持 `JSON.stringify(row).length`：三語文案已標明是估算，改用 `TextEncoder` 也量不出 IndexedDB 的實際成本。

### M-03　資料夾備份錯誤處理

`entrypoints/overview/sections/backup.ts:168-185` 的 `savedBackupDir()` 與 `ensureRw(dir)` 不在 `try/catch` 內，權限請求拋錯會變成未捕捉的拒絕。備份 JSON 寫入後，`viewer.html` 寫入失敗時畫面顯示 `ov.backupWriteError`，讓人以為備份沒存到。修法：把兩者納入錯誤處理，兩次 `writeFileTo` 分別捕捉；只有 `viewer.html` 失敗時，明確告知備份檔已寫入（新增三語文案）。跨分頁同時備份到同一資料夾的情境罕見，不加 Web Locks。

### M-04　還原後的結果回報

`entrypoints/overview/sections/backup.ts:254-267` 把 `restoreBackup()` 與 `ctx.reloadState()` 放在同一個錯誤處理區塊。資料已提交但畫面載入失敗時，會誤報匯入失敗；使用者照做重送備份，又會因為目的地非空而被拒。修法：分開判斷，畫面載入失敗時提示重新整理頁面。

偏好的 localStorage 寫入失敗（`utils/backup.ts:1631-1638` 呼叫的五個函式會自行吞掉例外）暫不處理：要改五個函式的介面，而且情境極少。

### M-05　活動配船板切換海域

`entrypoints/overview/sections/tag-board.ts:617-634` 的 `#tb-area` change listener 直接改寫閉包變數 `areaId` 與 `plan`，再依序 `await` 多個讀寫。使用者在期間切換海域時，兩個流程會交錯寫入。修法沿用 `backup.ts`、`live-state.ts` 的世代 token 寫法：每次切換遞增世代，當次的海域與計畫用區域變數傳遞，每次 `await` 後核對世代，仍有效才寫回共用狀態並重繪。這是依程式路徑推論的競態，尚未重現。

---

## 四、Batch 3 與不施作項目

### 4.1 Batch 3

- **M-07**：`utils/event-projector.ts:610-613` 的 `markLatestBossCleared()` 改用 `.where('ts').aboveOrEqual(seenTs)` 縮小範圍（`db.sorties` 已有 `ts` 索引，`utils/db.ts:883`），測試替身補上對應方法。`captureResources()` 的 `seen`、`clear` 有先後相依，又沒有量測證明它是瓶頸，維持原樣。
- **M-08**：`entrypoints/background.ts:357-363` 的 `void (async () => …)()` 補 `.catch()` 記錄錯誤。程式明寫「先記錄再通知：寧可漏發也不重發」，這是刻意的取捨，不新增失敗狀態，也不改 `db.notified` 結構。
- **L-02**：`utils/ship-obtained.ts` 每次回港讀整張表。2026-12-14 量測：開發者帳號備份有 2348 筆，近半年每月新增約 350 筆。以同結構資料在 IndexedDB 量讀取時間（15 次取中位數）：

  | 筆數 | 整表 `getAll` | 只讀主鍵 | 只查港內 437 艘 |
  |---:|---:|---:|---:|
  | 2348（現況） | 2.8 ms | 0.7 ms | 1.9 ms |
  | 5000 | 7.7 ms | 1.5 ms | 2.1 ms |
  | 15000 | 20.4 ms | 4.0 ms | 2.2 ms |
  | 30000 | 44.9 ms | 8.2 ms | 2.4 ms |

  後續改為回港時只留港內艦（含重複艦）、每條艦線第一筆與手填列（見 `docs/engineering/roster.md`），開發者帳號的表由 2348 筆降到 437 筆，且不再隨遊玩時間增長，讀整張表的成本因此固定。

### 4.2 L-04　長檔案拆分

**判斷依據**　不以行數為準，而看「改動時要讀多少」：常改的區塊夾在幾千行裡，每次修改都要在整個檔案裡定位，界線不清也容易誤觸別的功能。2026-12-14 以 `git blame` 統計近三個月（2026-09-14 起）的修改：

| 檔案／區塊 | 行數 | 近三月改過的行 | 相關 commit |
|---|---:|---:|---:|
| `utils/state.ts` 全檔 | 6238 | — | 53／252 |
| 反應器：出擊戰鬥核心（`onPortPort`、`onReqMapStart`／`Next`、`onReqSortieBattle`、`…Battleresult`、`onGobackPort`、演習結算） | 606 | 240 | 22 |
| 反應器：分派 `applyEvent`（if-else 鏈，夾 13 段內嵌處理） | 217 | 215 | 13 |
| 反應器：工廠改修（`onGetMemberKdock`、`onReqKousyou*`、`onReqMemberItemuse`） | 201 | 119 | 7 |
| 反應器：主檔 `onStart2GetData` | 188 | 55 | 10 |
| 反應器：任務（`onGetMemberQuestlist`、`onReqQuestClearitemget`） | 125 | 74 | 9 |
| 任務追蹤與任務檢視（`bumpQuestProgress`～`questTrackingDetail`、`quests_`～`questOnceCatalogNos_`） | 690 | 665 | 14 |
| 唯讀檢視：艦隊計算、遠征檢查、基地航空隊、關卡量表 | 935 | 86 | 1～2 |
| `entrypoints/panel/main.ts` 全檔 | 2871 | — | 47／252 |
| `renderSortie`（單一函式） | 461 | 239 | 11 |

**拆法**

- **出擊期間欄位的重設收成一處**：`onPortPort` 與 `onReqMapStart` 各自重設同一批約 15 個出擊期間欄位，新增欄位時漏改一邊，上一次出擊的狀態就會殘留。收進 `resetSortieScope()`，兩處都呼叫。
- **任務**：任務追蹤、任務檢視與兩個任務處理函式搬進 `utils/quest-tracker.ts` 的 `QuestTracker`，由 `GameState` 持有；它只寫任務自己的狀態，相依的私有成員多是任務與演習狀態本身，一起搬。外部呼叫的方法在 `GameState` 保留同名轉呼叫，呼叫端不改。
- **主檔**：解析搬進 `utils/master-data.ts` 的 `applyStart2(tables, api)`，直接寫入 `GameState` 的主檔表；各表維持原本「全量重建」或「同 id 覆寫」的方式，不改成回傳新表，否則重登時累加型的表行為會變。`GameState` 只清自己的衍生快取再呼叫它。
- **工廠改修**：搬進 `utils/factory-tracker.ts` 的 `FactoryTracker`，經 `GameState` 的方法改寫共用的裝備與資材。`kdockData` 另有母港、`require_info`、`getship` 寫入，留在 `GameState`。
- **分派改路由表**：`applyEvent` 改為「路徑 → 處理函式」的表，內嵌處理各自成為有名字的處理函式放回所屬領域；戰鬥封包家族的判斷保留為一條明確判斷式。排在所有搬移之後，路由表只寫一次。
- **面板戰況區**：`renderSortie` 依現有 `sortie-*.ts` 模組的慣例拆成數個模組。

**不拆**

- **出擊戰鬥核心**：這 606 行輪流改寫同一批出擊期間狀態，順序細節多，分散到多個檔案會更難掌握。先以 `resetSortieScope()` 收掉重複重設；把出擊期間欄位包成物件是大量機械式改動，目前不做。
- **穩定的唯讀檢視**：近三月只改過一兩次，搬移只讓行數變少，效益低。
- **面板資料流**（`consume`、`pump`）：面板收事件的核心路徑，拆開沒有好處。

**施作規則**　每一步只搬移、不改行為，各自通過測試、型別檢查與正式 build，一步一個 commit。完成後 `state.ts` 為 5121 行（另有 `quest-tracker.ts` 825、`factory-tracker.ts` 245、`master-data.ts` 200 行），`panel/main.ts` 為 2298 行。被搬出的模組對 `state.ts` 只用 `import type`，避免執行期循環匯入；它們要用的共用小函式因此移到 `boss-node.ts`、`positive-id.ts`。

### 4.3 M-06

不施作，理由：

- `wxt.config.ts` 沒有 `externally_connectable`，一般網頁無法直接送 `runtime` 訊息給 background，能送的只有本擴充自己的頁面與 content script。
- 正式 build 的 `host_permissions` 為空，`captureVisibleTab` 只能靠使用者操作時取得的 activeTab。
- 依訊息用途核對來源 URL、建立預設拒絕路由，改動面大，還可能誤擋帶 `sender.tab` 的獨立視窗面板與劇場腳本的共用訊息，換到的防護有限。

### 4.4 資安補充

被動 axios 擷取、MessageChannel 握手、列舉式備份重建與零 `host_permissions` 的現況，與 `docs/account-safety-audit.md` 一致。插入 HTML 樣板的動態字串一律經 `utils/html-escape.ts` 的 `esc()`，動態 CSS class 與 URL 使用白名單，不為了改用 `textContent` 重寫既有渲染結構。

---

## 五、施作批次

每批各自通過測試、型別檢查與正式 build。

| 批次 | 項目 | 狀態 |
|---|---|---|
| 0 | L-01、M-01 | 2026-12-14 完成，commit `c26ddd5` |
| 1 | H-01、H-02、H-03（§2.1～§2.5），以及被略過步驟的玩家提示（§2.2，預覽 `tools/preview/panel-notice.ts`） | 2026-12-14 完成，commit `d45e4b3`；開發者已確認面板即時更新 |
| 2 | M-04、M-03、M-02＋L-03、H-04、M-05 | 2026-12-14 完成，commit `d45e4b3` |
| 3 | M-07、M-08、L-02 | 2026-12-14 完成，commit `d45e4b3`；L-02 改以清理入手紀錄解決，commit `0b49e5a` |
| 4 | L-04：0 `resetSortieScope()` → 1 任務 → 2 主檔 → 3 工廠改修 → 4 路由表；5 面板戰況區（不同檔案，可與前面並行） | 已完成 |

Batch 1 動到 `utils/background-ingestion-lifecycle.ts`、`utils/ingestion-persistence.ts`、`entrypoints/background.ts`、`entrypoints/bridge.content.ts`、`utils/runtime-message.ts`、`utils/event-pruning.ts`，並同步更新：

- `tests/background-ingestion-lifecycle.test.ts:72-115`：從「復原失敗時不寫入新事件」改為「新事件保存為 `pending`，副作用不超前」。
- `docs/engineering/capture.md` 的 ingestion lifecycle 段落（`AGENTS.md` 硬約束 4 已先修訂）。

---

## 六、驗收案例

以記憶體 IndexedDB、可控制完成順序的非同步測試及本機模擬頁面驗證，不連線實際遊戲。

| 編號 | 批次／項目 | 條件 | 預期結果 |
|---|---|---|---|
| T1 | 0／L-01 | 在任一星期執行改修日程測試 | 通過 |
| T2 | 0／M-01 | 20 萬元素陣列，最後一個元素含 `api_token`；另測不含的版本 | 前者回傳 `true`，後者 `false`，都不爆堆疊 |
| T3 | 1／H-01 | 較早的事件持續以可重試錯誤失敗時送入新事件 | 新事件保存為 `pending`、回覆成功、bridge 不重送，副作用不先於較早事件 |
| T4 | 1／H-01 | 保存本身失敗 | 回覆 `persist-failed`，bridge 以同一 envelope 重試一次；成功時只存一筆 |
| T5 | 1／H-02 | A 以可重試錯誤失敗後送入 B，之後 A 恢復正常 | 下一次收件先完成 A 再處理 B，同時最多一筆 `processing` |
| T6 | 1／§2.2 | 某步驟拋出不可重試錯誤（`TypeError`、`DataError`、通知 API 錯誤） | 該步驟記錄後略過，其餘步驟與後續事件照常，事件標 `done`；面板顯示略過提示，摘要不含封包內容與請求參數 |
| T7 | 1／H-03 | `kc:api` 訊息的 `captureId` 缺漏、全空白或非字串 | 拒絕且不寫入，bridge 不重試 |
| T8 | 1／H-03 | 投影游標已越過 `pending`／`processing` 列時觸發裁剪 | 未完成列保留；無狀態的歷史列照舊規則裁剪 |
| T9 | 1／§2.4 | 入渠開始事件延後處理，之後已有較新的母港封包 | 修理時間取自本事件之前最近的母港，以事件 `ts` 起算；已過期不排程 |
| T10 | 2／M-04 | 還原提交成功但畫面重載失敗 | 不顯示匯入失敗，提示重新整理 |
| T11 | 2／M-03 | `viewer.html` 寫入失敗；權限請求拋錯 | 前者明示備份檔已寫入；後者顯示錯誤，沒有未捕捉的拒絕 |
| T12 | 2／M-02 | 確認後候選增加、數量相同但主鍵不同、變成空集合 | 前兩者中止並更新統計，只有空集合顯示無可刪除 |
| T13 | 2／L-03 | 備份分區開啟時，另一分頁新增重播 | 統計可刷新，刪除前重新核對 |
| T14 | 2／H-04 | JSON 字串請求、鍵名含 `{"`、編碼過的 `api%5Ftoken`、含日文與 `&`、`=`、`+`、空白的合法改名值 | 前兩者捨棄請求內容；編碼鍵仍被移除；合法改名值完整保留 |
| T15 | 2／M-05 | 快速連續切換海域 | 只有最後一次切換寫入並重繪 |
| T16 | 3／M-07 | 改用索引後判斷斬殺 | 結果與改前相同 |
