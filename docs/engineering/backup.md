# 母港快照、備份還原與重播保留

## 母港快照與資料備份還原

**快照用途**：LLM 報告是給人／LLM 讀的 Markdown，格式不可逆解析；母港狀態也不能只靠
重播 `db.events` 即時重建，而 `db.events` 本身會被事件裁剪到約兩個登入世代，完全解除
安裝再重裝＝`db.events` 歸零，重播出來什麼都沒有，要等使用者重新登入遊戲才會恢復。

**解法：新增 `db.snapshot` 表**（`utils/db.ts` `SnapshotRow`，schema v7）——不受事件裁剪
影響，`path` 為主鍵、每個 path 只留最新一筆。`background.ts` 的 `SNAPSHOT_PATHS` 定義
寫入時機（`ingestEvent()` 收到以下 path 就 `put`）：
`api_start2/getData`（**最關鍵**：艦種/裝備 master 表唯一來源，缺了它 `shipName()`/
`gearName()` 只能回退日文原名、`stype`/`maxeq` 等衍生欄位全缺）、`api_port/port`
（艦娘/艦隊/資源/暱稱/Lv）、`api_get_member/require_info`／`slot_item`（裝備庫）、
`api_get_member/base_air_corps`／`mapinfo`（基地航空隊/關卡量表）、`useitem`／`payitem`（道具）、
`mission`（遠征清單：遠征組合建議與開放頁判斷哪些遠征能派）。以上都要在 `KEEP_RECENT` 保護名單內：
裁剪若留下較早的基石（例如 `start2`）卻刪掉某 path 的最後一筆，該 path 的快照不早於第一筆 raw event、不能當
baseline，恢復時就會遺失（`tests/event-pruning.test.ts` 把關）。刻意不含
`api_get_member/questlist`（任務清單靠多頁累積，單一 path 只留最新一筆的快照設計留不住
完整分頁，優先權較低）。`planStateRecovery()` 只在 raw events 為空時採用 legacy snapshot；
raw events 存在時，僅採用 `eventId` 嚴格小於第一筆 retained raw event ID 的 snapshot 作
baseline，再以同一套 `GameState.applyEvent()` reducer 重播 raw events，避免較新的 snapshot
污染較舊事件的 state context。

**現行備份契約（`BACKUP_SCHEMA_VERSION = 18`，`kind: full`）**：一份完整檔帶 `snapshot`、`sorties`、
`expeditions`、`factory`、`wanted`、`shipObtained`、`eventPlans`、`resources`、`resourceMarks`、
`questObserved`、`itemUse`、`questSeen`、`goals`、`materialUse`、`sortieBills`、`senkaRankings`、`senkaMonths` 與 `replays`。不含 raw `events`、`notified`、`mapLabels`（遊戲地圖資源的配對結果，再開一次該地圖即重新取得）、
projection metadata，也不含語言／主題／各分區篩選等顯示偏好。

- 選填欄位 `questFlow`：任務導覽的釘選與人工完成（`api_no` 名單），還原後覆寫本機這兩項；舊檔
  缺席則不碰既有釘選。
- 選填欄位 `sortieExclude`：「不記錄的海域」名單（見 [records.md](records.md)）。匯出帶當下名單，
  還原在 IndexedDB 提交後才覆寫本機名單，缺席則不碰；只接受正規寫法的通常海域編號
  （`1-1`～`9-9`）且不得重複。只有這項設定、資料表全空時仍視為空備份，不寫檔。
- 選填欄位 `sortieExcludeCatch`：不記錄的海域「仍統計道具掉落」開關（布林值），還原時機同
  `sortieExclude`，缺席則不碰。`sorties` 列的選填 `catchOnly` 只接受 `true`；舊版程式驗證時會
  略過這個欄位，降版還原後這些列會出現在出擊紀錄，但不會遺失。
- `questObserved` 以來源 event id 冪等保存；選填的 `m`（8 項實收資材）、`sel`（選擇報酬參數原值）、`bonus`
  （`api_bounus` 精簡原值）只在 v16 以後接受，v15 以前的檔案夾帶時拒絕。`itemUse`（道具使用／兌換）同樣以來源
  event id 冪等保存並進 `highestReferencedEventId()`，`m` 為 8 項非負整數或 null。
- `questSeen` 以 questNo 為主鍵、min／max 合併首末觀測，
  兩個 event id 都進 `highestReferencedEventId()`。`questSeen` 另有選填的 `title`／`detail`（最近一次觀測的
  遊戲原文），舊備份沒有這兩欄，照常還原；不是索引欄位，不需升 DB 或備份版本。`eventPlans` 與 `goals` 是純使用者輸入、不參照
  event id，不進 `highestReferencedEventId()`。
- `goals`（目標規劃，見 [goals.md](goals.md)）的改造目標主鍵必須與內容一致（`remodel:${shipId}`）。
  備蓄目標（`kind: 'stockpile'`）只在 v12 以後接受，主鍵固定為 `stockpile`，`until` 為 null 或有效的
  `YYYY-MM-DD`；v11 以前的檔案夾帶時拒絕。整張表算在「還原目標資料」之內，目的地已有目標時整批拒絕。
- `resources` 的選填 `exp`（`api_port/port` 擷取的提督累計經驗值，非負安全整數）只在 v13 以後接受；
  `api_get_member/material` 與舊資料列不帶此欄，缺席維持缺席，v12 以前的檔案夾帶時拒絕。
- `sorties` 的量表與斬殺原始事實選填欄位（`flagshipSunk`、`flagshipDamage`、`gaugeAtStart`、
  `exmapRate`、`firstClear`、`landing`、`clearedBy`）只在 v14 以後接受，v13 以前的檔案夾帶即拒絕；
  缺席維持缺席，不補預設值。下限：`flagshipDamage`、`gaugeAtStart.type`、`gaugeAtStart.now`、
  `landing.now`、`landing.sub` 皆允許 `0`；`gaugeAtStart.max`、`gaugeAtStart.gaugeNum`、`exmapRate`、
  `landing.max` 下限 `1`；`firstClear` 嚴格 `0 | 1`；`clearedBy` 嚴格 `'battle' | 'mapinfo'`。
- `senkaRankings`（v15 起）：主鍵必須與內容一致（`self:${publishedAt}` 或 `cutoff:${publishedAt}:${rank}`），
  `publishedAt` 必須精確對齊每日 03:00／15:00 JST 公布時刻；`self` 與 `mode: 'auto'` 必帶正安全整數
  `eventId` 並納入 `highestReferencedEventId()`，`mode: 'manual'` 不得夾帶 `eventId`。
- `senkaMonths`（v15 起）：純玩家手輸、不參照 `eventId`；主鍵 `month` 嚴格為 `YYYY-MM`，`finalTier`
  嚴格為 `'top5' | 'top20' | 'top100' | 'top500' | 'out'`。
- 選填欄位 `senkaTarget`（v15 起，戰果目標設定，存本機 localStorage，見 `utils/senka-prefs.ts`）：
  三態：`undefined`＝舊檔缺席、還原時不動本機設定；`null`＝明確不設目標、還原時清除本機目標；
  物件＝`{ type: 'rank', rank: 5 | 20 | 100 | 500 }` 或 `{ type: 'custom', score }`（非負安全整數）。
  v14 以前的檔案夾帶即拒絕；還原在 IndexedDB 提交後套用；只有這項設定、資料表全空時仍視為空備份。
- 選填欄位 `improvePins`（v17 起，工廠改修裝備釘選的 master id 清單，存本機 `localStorage` 鍵 `kc-improve-pins`，
  面板與總括共用並以 `storage` 事件同步，見 `utils/improve-pins.ts`）：保留玩家釘選先後、元素必須為正安全整數
  且不得重複。舊檔缺席時還原不動本機釘選，`[]` 則覆寫清空，v16 以前的檔案夾帶即拒絕；還原在 IndexedDB 提交後套用；
  只有這項設定、資料表全空時仍視為空備份。面板上次選中的大類偏好 `kc-panel-improve-cat` 不進備份。
- 出擊紀錄的 optional 欄位（`SortieLogRow.getExp`／`mvp`／`mvpEscort`／`enemyName`、
  `ReplayRow.fleet3`／`fleet4`／`lbas`）缺席即維持缺席，舊備份不會被拒，也不補預設值。
  `SortieLogRow.useItemDrops` 的三態都要原樣往返：缺席維持缺席，`[]` 不得被丟掉或當成缺席，
  重複 id 不去重；元素必須是正整數，否則整批拒絕。
- `wanted` 匯入時重配自身自增 id，但保留 eventId reference。

**舊版相容**：每個版本的表組合各自固定（`determineKind()`），舊檔不會因缺少後來新增的表被拒，
新檔也不得少帶或夾帶。

| 版本 | 形式 | 新增 |
|---|---|---|
| v1 | legacy-full（無 kind） | — |
| v2 | restore／replays 拆檔 | — |
| v3 | 拆檔 | `shipObtained` |
| v4 | 拆檔 | `eventPlans` |
| v5 | 拆檔 | `resources`、`resourceMarks` |
| v6 | 單一 full | 拆檔合併為完整檔 |
| v7 | full | `questObserved` |
| v8 | full | `questSeen`、選填 `sortieExclude` |
| v9 | full | `goals` |
| v10 | full | `materialUse` |
| v11 | full | `sortieBills`；`materialUse` 新增 `airSupply` 與 bucket 的選填 `shipId` |
| v12 | full | 表組合同 v11；`goals` 新增備蓄目標（`kind: 'stockpile'`）。升版讓舊版擴充明確回報「不支援較新的備份版本」 |
| v13 | full | 表組合同 v11；`resources` 新增選填 `exp`（`api_port/port` 提督累計經驗值）。升版讓舊版擴充明確拒絕，而不是默默丟掉 `exp` |
| v14 | full | 表組合同 v11；`sorties` 新增戰鬥當下量表與斬殺原始事實欄位（`flagshipSunk`、`flagshipDamage`、`gaugeAtStart`、`exmapRate`、`firstClear`、`landing`、`clearedBy`）。升版讓舊版擴充明確拒絕，避免重建列時默默遺失欄位 |
| v15 | full | 新增 `senkaRankings`、`senkaMonths` 與選填 `senkaTarget`（三態：`undefined`／`null`／目標物件） |
| v16 | full | 新增 `itemUse`；`questObserved` 新增選填 `m`、`sel`、`bonus`。兩者都由 background 寫入、raw events 會被裁剪，不進備份就遺失該期間的對帳證據 |
| v17 | full | 表組合同 v16；新增選填 `improvePins`（工廠改修裝備釘選 master id 清單，面板與總括共用）。升版讓舊版擴充明確拒絕，避免還原時默默遺失釘選 |
| v18 | full | 表組合同 v17；`sorties` 新增選填 `dropNew`（打撈當下鎮守府有沒有這條艦線）。v17 以前夾帶即拒絕，升版讓舊版擴充明確拒絕，避免還原時默默丟掉 |

v1 與 v6 以後可單檔匯入；v2–v5 的拆檔可同次選取，或分兩次選取後由介面在記憶體暫存湊成一對，
再正規化成現行完整版本以一個 transaction 還原。

匯入**不是 merge，也不會警告後覆寫**。第一次僅接受沒有 raw events、notified、projection
metadata、目標 rows，且 events generator 未被未知資料推進的乾淨環境。後續只有
`meta['backup-restore']` marker 證明的 complementary split file 可接續；重複匯入與來源不明
既有資料一律拒絕。`meta['game-page']`（遊戲頁靜音／語言鏡像）、`meta['cond-phase']`（士氣回復相位推估）、`meta['post-process-skips']`（後處理略過步驟摘要）與 `meta['alarm-schedule']`（跨瀏覽器重啟鬧鐘排程）
不引用 event id、不參與投影，乾淨環境判定略過。備份分區介面以唯讀 `canRestoreBackup()` 事前檢查乾淨環境，已有本機資料時停用一般匯入按鈕並顯示常駐提示，底層 `restoreBackup()` 仍保留完整 transaction 檢查。validation、destination preflight、所有 writes、event-ID sequence reservation／
high-water 與 import marker 在同一 transaction；任一失敗完整 rollback。future local raw event ID
保證高於備份所有相關來源 event ID。restore/replays 可依受支援順序接續，但不表示兩檔必然同源。

**覆蓋還原（`replaceBackup()`，跨機／跨瀏覽器接力同步）**：只在已有本機資料時由 UI 顯示獨立覆蓋流程；僅接受非空完整備份（`full`／`legacy-full`），於單一 IndexedDB `'rw'` 交易內清空 `events`、`notified`、全部 18 張備份表與 `projection`／`backup-restore`／`cond-phase`／`post-process-skips`（保留 `game-page` 靜音／語言偏好與 `mapLabels`；若已有 `alarm-schedule` 則清空排程項使舊鬧鐘觸發時被忽略），維持 `events` 自增序號嚴格單調遞增（取既有 generator 與來源最大 eventId 較大者之後續），最後寫入新資料與本機偏好；任一步驟失敗完整回滾。介面於原生 `<dialog>` 顯示本機與即將匯入備份的雙邊摘要（總筆數、出擊／遠征／重播數、最新紀錄時間），若備份較舊或筆數較少則顯示醒目警告，並預設在覆蓋前先自動下載安全備份 `kanmusu-before-replace-YYYY-MM-DD-HHmmss.json`（下載失敗即中止覆蓋）。

## 雲端備份與重播保留

**雲端備份邊界**：Google Drive／WebDAV 原生 API 需要額外權限；備份大小與重播保留策略則
由資料內容決定，兩者分開處理。

**(A) 雲端備份走 File System Access API（`entrypoints/overview/fsa.ts`），不碰任何新權限。**
Google Drive／WebDAV 原生 API 需 `identity`(OAuth)＋`host_permissions`（googleapis）或
`optional_host_permissions`（WebDAV 主機），都是「新增權限」，違反權限精簡（與 LLM 子系統
採相同權限邊界）。FSA 是 secure context 網頁 API，overview 一般頁面即可用：使用者選
一次資料夾（指向 Google Drive Desktop／WebDAV 掛載磁碟等**同步夾**），擴充只把檔案寫進去，
上雲同步是桌面同步客戶端的事——延續 MCP 路徑「存檔就結束、出不出境由使用者 OS 決定」的
同一套哲學。目錄 handle 存獨立原生 IndexedDB（`kc-fsa`，不動 Dexie schema）；重開分頁後
handle 仍在但需使用者手勢重新授權（`queryPermission`→`requestPermission`）。無 FSA 支援
的瀏覽器（Firefox/Safari）退回純下載。

**(B) 備份使用單一完整檔。** 檔名以 `backupFileName()` 產生的
`kanmusu-backup-YYYY-MM-DD-HHmmss.json` 為準（本地時間；同秒撞名加序號）；舊的
`kanmusu-backup.json` 仍可相容匯入。完整檔同時帶 snapshot、所有永久紀錄與 `db.replays`。
完整檔才能還原編成、逐節點戰鬥、支援與基地航空隊；空間管理仍由保留規則明確
決定，裁剪後的詳情不會在後續完整備份中假裝存在。

`viewer.html`（`viewer-html.ts`）除隨資料夾備份一併寫入外，在「檔案匯出／匯入」工具列亦提供獨立「下載離線提取器 (`viewer.html`)」按鈕（零新權限，供無 FSA 支援的 Firefox／Safari 或單檔匯出使用者取得）：單檔離線、內聯 `toKc3Replay`，任何人用瀏覽器開它、載入完整備份就能逐場複製 battleplayer 物件／開公開重播頁，**不需要擴充**。它是擴充外的獨立檔案，讀不到 Firefox 的資料權限，所以改以頁面說明揭露會把資料交給外部網站；送出的資料不含提督暱稱。

**(C) 重播保留規則（`utils/retention.ts`＋backup 分區「重播層裁剪」UI＋sortie-log 釘選/刪除）。**
玩家取捨＝「大部分週回/路過場是耗材、少數關鍵場是紀念品」，故先保護、剩下才進裁剪窗。
`planRetention()` 保護判定（由上而下，任一命中即永久保留）：手動 ★ 釘選（`ReplayRow.pinned`）
→ 打撈到新船（`newShipSortieKeys`：與面板、打撈紀錄同一判準，共用 `drop-new-ship.ts`——照用 `SortieLogRow.dropNew`，缺欄位的舊紀錄以艦線第一次自動入手推算）→ 斬殺（`SortieLogRow.cleared`）→ 活動
boss（`diff>0` 且 boss）→ **所屬海域尚未通關（攻略中全保留**，解謎/索敵過程場先留，直到量表
擊破）；皆非則只留最近 `keepRecentDays` 天（預設 45，覆蓋一次活動全期）且保底最近
`keepRecentCount` 場（久違回歸者不被清光）。設定存 localStorage，UI 顯示「可裁剪場數／估計
釋放 MB」、手動裁剪只刪 `db.replays`（保留 sorties 摘要索引）。純函式已用 node 餵情境驗證
（新船/斬殺/釘選/攻略中/保底 N 場/超窗裁剪）。
