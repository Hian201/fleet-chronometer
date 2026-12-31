# Firefox 套件化可行性評估與實作計畫

狀態：**已上架**。1.1.1.5 於 2026-12-31 在 Firefox 附加元件公開：https://addons.mozilla.org/firefox/addon/fleet-chronometer/ 。下文是 2026-12-01、以 `1.1.1.3` 為基準的評估；現行行為以 `docs/engineering/` 與程式碼為準。

定案：資料權限採 §3.1 路線 2（`required: ['none']`＋`optional: ['websiteContent']`），外部重播去掉提督暱稱；`viewer.html` 採 (a) 頁面揭露；發布走 AMO Listed，送審文件在 `amo/`。

本檔評估將 `fleet-chronometer` 建置並發布為 Firefox WebExtension（MV3）的可行性、相容性缺口、AMO 資料流與審查條件，以及分階段實作與驗收計畫。所有判斷均以目前程式碼、實際建置輸出與 Mozilla／WXT 規格為準；尚未在真實 Firefox 實機確認的行為均明標為待驗證，不以推測替代實測。

---

## 1. 總結評估

**結論：技術可行性高，核心架構改動幅度小；開工前最需要補足的是「AMO 資料流／私密瀏覽定調」與「背景事件頁／瀏覽器重啟後的鬧鐘生命週期」。**

### 既有架構的有利條件

1. **已全面採用標準 `browser.*` API**：`entrypoints/` 與 `utils/` 已統一透過 WXT 的 `browser` namespace 呼叫擴充 API，無裸 `chrome.*` 呼叫；`utils/runtime-reply.ts` 一律採 `sendResponse`＋`return true` 回覆訊息，Chrome 與 Firefox 皆支援。
2. **純核心與標準儲存層**：`utils/state.ts`、`utils/battle.ts`、`utils/event-projector.ts` 等核心零瀏覽器 API 相依；資料庫為標準 IndexedDB（Dexie），完整備份 JSON（`BACKUP_SCHEMA_VERSION = 15`）可在 Chrome 與 Firefox 之間雙向匯出與還原。
3. **WXT MV3 建置已可一次通過**：實測 `npx wxt build -b firefox --mv3` 可於 1.7 秒內零錯誤產出 `.output/firefox-mv3/`（總計 6.02 MB），且全專案（含 `lzma_worker.js`）無任何 `eval`、`new Function` 或 `document.write`。
4. **Chromium 專屬 Web API 已有降級**：File System Access API（`entrypoints/overview/fsa.ts`）與 Chrome 內建 AI Prompt API（`entrypoints/overview/sections/llm.ts`）皆已透過特徵偵測回退提示，不會在 Firefox 拋錯。
5. **CSS 已預留標準寫法**：捲軸樣式已並存 `scrollbar-width: thin` 與 `::-webkit-scrollbar`；全專案 18 處 `summary::-webkit-details-marker` 均已搭配標準 `list-style: none`。

### 優先順序盤點（區分確定缺口、待重現風險與低優先清理）

| 優先級 | 項目 | 性質 | 摘要 |
|---|---|---|---|
| **P0（開工前定調）** | **AMO 資料流盤點與 `data_collection_permissions` 核對** | 政策／合規 | 情報總括有 4 個第三方工具入口會在點擊後將遊戲資料（含重播中的提督暱稱 `hq`）放進 URL fragment，須先對照 Mozilla 政策確認宣告分類、同意流程與 `PRIVACY.md` 補述，不可直接假設 `required: ['none']` 無爭議 |
| **P0（開工前定調）** | **私密瀏覽（Private Browsing）支援邊界** | 政策／Manifest | Mozilla 禁止儲存私密瀏覽工作階段的資料；若首版排除支援，應在 Firefox manifest 明設 `incognito: 'not_allowed'` 並納入驗收 |
| **P0（確定須修改）** | **建置切到 Firefox MV3 與 `browser_specific_settings.gecko`** | 阻斷（建置） | `package.json` 的 `build:firefox` 預設建 MV2，WXT 會遺失 `optional_host_permissions`；須改為 `--mv3` 並宣告 Gecko ID、最低版本與資料蒐集宣告 |
| **P0（確定功能缺口）** | **Firefox 鬧鐘跨瀏覽器重啟還原** | 功能缺口 | 依 MDN，Firefox 的 `browser.alarms` **不會**跨瀏覽器重啟保留；本專案 `entrypoints/background.ts` 目前沒有 `runtime.onStartup` 或啟動鬧鐘還原入口，瀏覽器重啟後尚未收到新母港封包前，既有遠征／入渠／士氣通知會全部消失 |
| **P1（須實機驗證）** | **跨 world 通道（`MessageChannel`）與背景事件頁生命週期** | 高風險實測 | 以獨立本機測試包驗證 Firefox Xray Vision 下 `interceptor`（MAIN）⇄ `bridge`（ISOLATED）握手並一路寫入 `db.events`；分開實測自然閒置卸載、可控背景中斷重連、瀏覽器重啟與原地更新 |
| **P1（待重現再決定）** | **Popup 呼叫 `permissions.request()` 的行為** | 待重現 | Mozilla 已在 Bug 1432083 修正部分工具列 popup 授權問題；先在 Firefox 140 ESR 與現行正式版以獨立測試包實測本專案的流程，確認是否仍會失焦關閉，再決定是否改由背景頁接手 |
| **P1（須實機驗證）** | **視窗搬移（popout）、面板彈窗高度、截圖、剪貼簿與外部工具開窗** | 中風險實測 | 實機確認 `windows.create({ tabId, type: 'popup' })`、`tabs.move` 移回、Firefox 網址列對面板 850px 高度的影響、`captureVisibleTab`、`ClipboardItem` 寫入 PNG，以及出擊模擬器跨 `await import()` 呼叫 `window.open()` 與超長 URL 備援 |
| **P2（可重現自檢）** | **AMO `addons-linter` 基線與 `sources.zip` 重建比對** | 發版程序 | 記錄固定版本 `addons-linter` 實際報告、依注入情境核對 DOM 跳脫，並以指定 Node／npm 版本驗證 `sources.zip` 重建結果與正式包逐檔一致 |
| **P3（低優先簡化）** | **移除 `registerContentScripts` 的 `css: []`** | 程式碼簡化 | Firefox 161 schema 對 `RegisteredContentScript.css` 沒有陣列長度下限，Gecko `ext-scripting.js` 只要求 `js` 或 `css` 至少一項非空（現行已提供 `js`），非阻斷項，順手省略即可 |

---

## 2. 與專案硬約束的對照

將本專案移植到 Firefox 不需放寬 `AGENTS.md` 的任何硬約束：

- **硬約束 1（被動觀察）**：維持在 MAIN world 掛 `window.axios` 回應攔截器，不改寫 `fetch`／`XMLHttpRequest`。Firefox 雖有 `webRequest.filterResponseData`，但依 [`docs/capture-contingency.md`](capture-contingency.md) §6 結論，該 API 讓回應流經擴充且需要安裝期網站權限，不予採用；維持與 Chrome 一致的單一觀察實作。
- **硬約束 2–6（資料安全、唯一擷取入口、持久化、投影與裁剪、純核心）**：全數不變。
- **硬約束 7（權限精簡）**：
  - 正式 Firefox MV3 建置維持 `host_permissions` 為空、DMM 頁維持 `optional_host_permissions`（`GAME_PAGE_MATCHES`）。
  - **Firefox 權限體驗差異**：Firefox 127+ 安裝提示會顯示靜態 `content_scripts` 宣告的 `*://*.kancolle-server.com/*` 並預設授予，且使用者事後可在附加元件管理員關閉該網站權限。文件與排錯說明須交代「若手動停用 `kancolle-server.com` 權限，擷取會完全中斷」。
- **硬約束 9–11（UI／三語／託管平台）**：介面文案、版面與 git 操作規則完全沿用。

---

## 3. AMO 資料流盤點與私密瀏覽策略（開工前須定調）

### 3.1 外部工具資料流完整盤點

本專案沒有自有後端、沒有遙測、沒有在背景自動送出任何網路請求。但**情報總括**（以及使用者自行匯出的離線 `viewer.html`）共有 **4 個第三方網站**，會在使用者主動點擊按鈕時以 `window.open(url, '_blank', 'noopener')` 開啟新分頁，並將資料編碼進 URL fragment（`#...`）。

雖然 URL fragment 不會隨初始 HTTP 請求送給伺服器，但**目的頁面的 JavaScript 可以讀取 fragment**，因此必須明確盤點並對照 [Mozilla 附加元件資料蒐集與傳輸政策](https://extensionworkshop.com/documentation/publish/add-on-policies/#data-collection-and-transmission-disclosure-and-control)：

| 第三方接收方 | 觸發入口與方式 | 傳遞方式與上限處理 | 放入 fragment 的實際欄位 | 含玩家識別文字？ |
|---|---|---|---|---|
| **KC3Kai Battleplayer**<br>`kc3kai.github.io/kancolle-replay/battleplayer.html` | 1) 出擊紀錄「開啟重播」（`entrypoints/overview/sections/sortie-log.ts:1878`），單次按鈕點擊<br>2) 離線匯出檔 `viewer.html`（`entrypoints/overview/viewer-html.ts:186`），僅存在使用者硬碟、非擴充執行 | `#fromLZString=<壓縮 JSON>`；URL ≥ 30,000 字元改開空白頁並改複製 JSON 到剪貼簿 | `utils/replay.ts:209`：`version`, `combined`, `fleetnum`, `sourceFleetnum`, `fleet1`, `fleet2`（艦娘 master ID、等級、裝備、改修、熟練、HP）、`battles`（各節點原始戰鬥封包）、`world`, `mapnum`, `diff`, `time`（UNIX 秒）、**`hq`（提督暱稱 `row.nickname`）** | **是**（`hq: row.nickname`） |
| **制空権シミュレータ（kc-web）**<br>`noro6.github.io/kc-web/` | 1) 出擊紀錄「制空計算」（`sortie-log.ts:1909`），單次點擊<br>2) 艦隊全覽「制空計算」（`fleet-overview.ts:373`），經範圍勾選 dialog 確認後點擊 | `#import:<encodeURIComponent(JSON)>`；出擊紀錄 URL ≥ 30,000 字元改開首頁並複製 JSON | `utils/deckbuilder.ts:216,458`：DeckBuilder v4 純數字（`version`, `hqlv` 司令部等級、艦隊 `f1`–`f4` 艦娘／裝備 master ID・等級・改修・熟練・HP・運・增設旗標、陸航 `a1`–`a3`；出擊版另附海域與逐格敵艦 ID／陣形 `s`、陸航派遣格 `sp`） | 否（純遊戲數值／ID） |
| **KanColleImgBuilder**<br>`kancolleimgbuilder.web.app/builder` | 艦隊全覽「編成圖」（`fleet-overview.ts:373`），經範圍勾選 dialog 確認後點擊 | `#<encodeURI(JSON)>` | `utils/deckbuilder.ts:216,589`：DeckBuilder v4 純數字（`version`, `hqlv`、所選艦隊 `f1`–`f4` 與陸航 `a1`–`a3`） | 否（純遊戲數值／ID） |
| **KC3Kai Sortie Simulator**<br>`kc3kai.github.io/kancolle-replay/simulator.html` | 出擊紀錄「出擊模擬器」（`sortie-log.ts:1934`），單次點擊 | `#backup=<LZMA+Base64>`；URL ≥ 30,000 字元改開空白頁並下載 `-simulator.json` | `utils/sortie-simulator-settings.ts:46`：我方主隊／隨伴／支援／陸航的艦娘裝備與素質、逐節點敵艦隊與陣形／夜戰／空襲旗標、`fleetChronometer`（`sortieKey`, `world`, `mapnum`, 路線與支援摘要） | 否（純遊戲數值／ID） |
| **明石の改修工廠（靜態參考連結）**<br>`akashi-list.me/` | 面板改修日程連結（`panel/index.html:6417,6426`），單次點擊 | 純靜態 URL，無 query／fragment | 無 | 否 |

#### 上架前必須釐清與處置的項目

1. **區分「純 `none`」與「`required: ['none']`＋`optional` 選用資料權限」兩條申報路線**：
   - Mozilla 規範的 `data_collection_permissions` 涵蓋由擴充交付至第三方讀取的資料。**移除或匿名化 `hq: row.nickname` 只能減少外送欄位（提督暱稱），其餘戰鬥封包、艦隊編成與海域紀錄仍須依 Mozilla 分類獨立評估**，不得把「拿掉 `hq`」直接等同於無需分類。
   - 開工前對照 [Mozilla 選用資料權限規範](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#optional-data) 在下列兩條路線擇一拍板：
     - **路線 1（純 `required: ['none']`）**：僅在核對確認「使用者主動點擊帶入第三方工具 URL fragment」不屬於 Mozilla 規定應申報之資料傳輸時採用；仍須在 `PRIVACY.md` 與按鈕提示清楚說明點擊後會帶入第三方頁面的欄位。
     - **路線 2（`required: ['none']` 搭配 `optional: [<對應類別>]`）**：若核對後認定帶資料開啟第三方工具屬於須申報之資料傳遞，應把該類別宣告在 **`optional`** 而非 `required`。如此核心被動監控仍維持零強制資料傳輸，使用者在安裝後拒絕或於 `about:addons` 撤銷該選用資料權限時，核心監控、本機紀錄與純本機匯出均不受影響；只有在點擊外部工具按鈕當下，才檢查／請求對應選用資料權限（`permissions.contains`／`permissions.request({ data_collection: [...] })`）。
   - **路線 2 必測驗收（僅限擴充內入口）**：使用者拒絕或事後撤銷該選用資料權限後，點擊擴充內重播、制空計算、編成圖或出擊模擬器按鈕**不得**開啟帶有編碼資料的第三方 URL（改為阻擋並提示，或僅提供純本機複製／下載）。
2. **明定離線 `viewer.html` 的揭露與授權邊界（與擴充內授權分開）**：
   - **邊界事實**：`entrypoints/overview/viewer-html.ts` 產出的 `viewer.html` 是單檔離線 HTML（目前只在支援 FSA 的資料夾備份時寫出；Firefox 因不支援 FSA 不會由擴充主動寫出該檔，但原始碼仍隨 bundle 打包，且使用者可能以 Firefox 開啟由 Chrome 產出的 `viewer.html`）。獨立檔案在瀏覽器直接開啟時**讀不到擴充的 `about:addons` 權限狀態**，無法套用擴充的選用資料權限開關。
   - **須獨立定案的行為（三擇一）**：
     - (a) 保留一鍵帶入第三方網址，但在 `viewer.html` 頁面與按鈕旁明確揭露會將重播資料（含 `hq` 與否）透過 URL fragment 交由 `kc3kai.github.io` 讀取；
     - (b) 加上點擊前確認提示（每次或勾選確認後才一鍵帶入）；
     - (c) 移除一鍵帶入，改為僅提供「本機複製 JSON」與「開啟空白重播頁」手動貼上。
   - **分開驗收**：驗收時將 `viewer.html`（獨立檢驗其頁面揭露與所選開啟行為）與擴充內按鈕的拒絕／撤銷權限流程分開處理，不混為同一條檢查。
3. **同步修訂 `PRIVACY.md`**：目前 `PRIVACY.md` 尚未提及上述四個使用者主動點擊的第三方工具跳轉（含重播中的 `hq`）與離線 `viewer.html` 的獨立行為；不論採哪一條路線，都應補上該表與說明，讓文字與程式碼完全一致。

### 3.2 私密瀏覽（Private Browsing）策略

- **政策約束**：Mozilla 附加元件政策禁止擴充將私密瀏覽工作階段的資料持久儲存到硬碟／IndexedDB。本專案的核心行為即為將觀察到的遊戲封包持久化寫入 `db.events`、`db.snapshot` 與各衍生表，且目前沒有依 `tab.incognito` 切換純記憶體模式的實作。
- **首版建議**：在 Firefox manifest 明確設定 **`"incognito": "not_allowed"`**（僅注入 Firefox 建置，不影響 Chrome）。這能由 Firefox 直接禁止在私密視窗啟用本擴充，避免違反資料儲存政策；若日後有私密瀏覽需求，再另案設計「私密視窗不落盤」模式。
- **驗收**：於 manifest 測試斷言 Firefox 產物含 `"incognito": "not_allowed"`，並於實機確認在 Firefox 私密視窗中擴充圖示不可啟用、不注入遊戲頁、不寫入任何資料。

---

## 4. 目標規格：為何選 Firefox MV3、最低版本與 Gecko ID 語意

### 4.1 選 MV3 而非 MV2

實測對照 `npx wxt build -b firefox`（預設 `.output/firefox-mv2/`）與 `npx wxt build -b firefox --mv3`（`.output/firefox-mv3/`）：

- **MV2 的問題**：WXT 轉換到 MV2 時會**遺失 `optional_host_permissions`**（未改寫進 `optional_permissions`），導致劇場模式／獨立視窗／拍照的動態授權失效，同時 `action` 轉成 `browser_action` 造成跨瀏覽器分叉。
- **MV3 的優勢**：與 Chrome 共用單一 manifest 結構（`action`、`optional_host_permissions`、`scripting`、`content_scripts[].world: "MAIN"`）。Firefox MV3 背景腳本為非持久 Event Page（`"background": { "scripts": ["background.js"] }`），閒置時會被卸載，與本專案既有的 SW 休眠恢復架構相容。

### 4.2 `browser_specific_settings.gecko` 設定與版本下限

1. **`id`（MV3 必備）**：用於維持同一擴充的固定識別（簽署、AMO 上架與跨版本更新判別）。
   - **更正與釐清（IndexedDB 保留語意）**：Firefox 實際上是以安裝時配置的**內部 UUID**（`moz-extension://<internal-uuid>`）定位該擴充的 IndexedDB，而非直接以 Gecko ID 作為儲存路徑。固定 Gecko ID 保證的是「**同一 profile 原地更新（upgrade）時保留內部 UUID 與既有的 IndexedDB 資料**」；至於解除安裝再重裝、暫時載入（`about:debugging`）或跨 profile 搬移，內部 UUID 會重新配置或資料被清除，資料保留一律交由本專案既有的備份／還原流程處理，不對外承諾「有固定 ID 就不會丟資料」。
2. **`data_collection_permissions`**：AMO 自 2025-11-03 起對新擴充強制要求，實際值依 §3.1 盤點與政策核對結果填入。
3. **`strict_min_version: "140.0"`**：由 `data_collection_permissions` 的最低支援版本決定，並同時涵蓋其餘全部特性門檻：

| 依賴能力 | 專案使用處 | Firefox 最低版本 |
|---|---|---|
| CSS `color-mix()` | `panel/index.html`、`overview/index.html` | 113 |
| CSS `:has()` | `panel/index.html` 編成版面 | 121 |
| MV3 靜態 `content_scripts` 安裝時預設授予主機權限 | `bridge.content.ts`、`interceptor.content.ts` | 127 |
| `ClipboardItem` 與 `navigator.clipboard.write()` 寫入 PNG | `entrypoints/panel/fleet-photo.ts` | 127 |
| `content_scripts[].world: "MAIN"` | `entrypoints/interceptor.content.ts` | 128 |
| `browser_specific_settings.gecko.data_collection_permissions` | AMO 新上架強制欄位 | **140** |

---

## 5. 逐模組相容性盤點

| 模組／功能 | 關鍵檔案 | Firefox 狀態 | 具體說明與處置 |
|---|---|---|---|
| **建置與 Manifest** | `wxt.config.ts`、`package.json`、`tests/manifest.test.ts` | **確定須修改（P0）** | 1) `wxt.config.ts` 改為 `manifest: ({ browser }) => ...`，僅在 `browser === 'firefox'` 注入 `browser_specific_settings.gecko` 與 `incognito: 'not_allowed'`。<br>2) `package.json` 的 `dev:firefox`／`build:firefox`／`zip:firefox` 加上 `--mv3`。<br>3) `build:manifestGenerated` 剝除正式版 `host_permissions` 的邏輯在 Firefox MV3 沿用。 |
| **背景事件頁與鬧鐘生命週期** | `entrypoints/background.ts`、`utils/background-ingestion-lifecycle.ts`、`utils/cond-alarms.ts`、`utils/db.ts` | **確定功能缺口（P0）** | Firefox MV3 使用非持久 Event Page；且依 MDN，**Firefox 的 `browser.alarms` 不會跨瀏覽器重啟保留**。目前 `background.ts` 沒有 `runtime.onStartup`（或 `onInstalled`）還原入口，且三類鬧鐘無法直接靠重播事件重建：`api_get_member/ndock` 未進 `SNAPSHOT_PATHS`、`db.events` 會被裁剪、`api_req_nyukyo/start` 當下以 `Date.now() + ndockMs` 估算（重跑會把通知往後延）、`db.notified` 亦僅記遠征。<br>**對策（詳見 §7 階段 2.1）**：在 `db.meta` 增設不參與投影／不進備份的排程表持久化原訂絕對時間，並將啟動還原排入 `BackgroundIngestionLifecycle` 的同一條順序 queue，防止與新封包競態覆寫。 |
| **封包擷取（MAIN ⇄ ISOLATED）** | `entrypoints/interceptor.content.ts`、`entrypoints/bridge.content.ts`、`utils/main-channel.ts` | **須實機驗證（P1）** | `world: "MAIN"` 使 `interceptor` 直接於頁面主世界存取 `window.axios` 與 `PerformanceObserver`。<br>**實測重點**：Firefox Xray Vision 下，`bridge` 建立 `new MessageChannel()` 並以 `window.postMessage(msg, location.origin, [channel.port2])` 轉移 port，兩端檢查 `e.source === window` 是否恒真、跨 compartment port 通訊是否零例外，以及事件頁卸載喚醒後 bridge 重連、健康度回填、同 `captureId` 重試去重是否完全正常。 |
| **Popup 權限授權流程** | `entrypoints/popup/main.ts`、`entrypoints/background.ts` | **待重現（P1）** | Mozilla 已在 Bug 1432083 處理工具列 popup 授權關閉問題；**先在 Firefox 140 ESR 與現行正式版實測**本專案 `startTheater()` 與拍照鈕的首次授權流程，再決定是否需要背景頁接手。<br>若實測確認仍會失焦關閉而需背景頁接手，實作與驗收必須涵蓋：<br>1) `permissions.request()` 仍須在點擊處理函式內直接同步呼叫（不得先 `await` 失去手勢資格）；<br>2) 使用者拒絕授權時正確清理暫存意圖、不誤切換；<br>3) 等待授權期間分頁切換或關閉時不誤注入／不誤操作他頁；<br>4) 已授權情境不產生新 `permissions.onAdded` 事件時仍走既有直接切換路徑；<br>5) 確保 `MSG_THEATER_TOGGLE` 只執行一次（不雙重觸發進了又退）。 |
| **動態註冊腳本（`css: []`）** | `entrypoints/popup/main.ts:176` | **低優先簡化（P3）** | 本機 Firefox 161 schema 的 `RegisteredContentScript.css` 沒有陣列長度下限，Gecko `ext-scripting.js` 只要求 `js` 或 `css` 至少一項非空，現行呼叫已提供 `js`，**非阻斷項**；且現行 `@wxt-dev/browser` 型別已允許省略 `css`，順手移除空陣列即可。 |
| **視窗適應與獨立視窗（Popout）** | `entrypoints/theater.content.ts`、`utils/theater.ts`、`entrypoints/background.ts` | **須實機驗證（P1）** | 實機確認：1) DMM 雙層 iframe 下 `window.top.postMessage` 轉發 Esc 與 `fitTheaterWindow` 外框差計算；2) `windows.create({ tabId, type: 'popup', width, height, left, top })` 是否保留遊戲框不重整；3) `tabs.move(tabId, { windowId: origin.windowId, index })` 從 popup 移回 normal 視窗是否成功；4) 比例鎖定 `windows.update` 是否流暢。 |
| **遊戲靜音與關頁警示** | `entrypoints/bridge.content.ts`、`entrypoints/background.ts` | **已相容／待實機驗證** | `tabs.update(tabId, { muted })` 為標準支援 API。跨源 iframe 的 `beforeunload` 須實機確認在 Firefox 有使用者互動後可確實攔截分頁關閉與重整。 |
| **拍照與編成寫真** | `entrypoints/popup/main.ts`、`entrypoints/bridge.content.ts`、`entrypoints/panel/fleet-photo.ts`、`utils/screenshot.ts` | **須實機驗證（P1）** | 實機確認：1) `activeTab`＋`tabs.captureVisibleTab()` 在 Firefox Fission 跨源遊戲 iframe 下的截圖與 `dpr` 換算；2) `bridge` 讀 `<canvas>` 的 WebGL 繪製時序；3) 擴充頁呼叫 `navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])` 是否免額外權限。 |
| **面板彈窗尺寸與字體排版** | `entrypoints/panel/main.ts`、`entrypoints/panel/index.html`、`utils/game-page.ts` | **須實機驗證（P1）** | 實機確認：1) Firefox `type: 'popup'` 是否允許 `fitPanelInnerWidth()` 以 `windows.update` 補正寬度；2) Firefox popup 唯讀網址列高度是否讓 `PANEL_WINDOW_HEIGHT = 850` 壓縮內容區、裁切 7 艘單行編成；3) 三語在 Firefox 系統字體度量下 `.chips` 是否換行。 |
| **情報總括：資料夾備份（FSA）與本機 AI** | `entrypoints/overview/fsa.ts`、`sections/backup.ts`、`sections/llm.ts` | **已知降級（已處理）** | Firefox 無 `showDirectoryPicker` 與 `LanguageModel`；兩者皆已特徵偵測並回退顯示三語說明，不需新增替代權限。 |
| **情報總括：外部工具跳轉** | `sections/sortie-log.ts`、`sections/fleet-overview.ts`、`utils/replay.ts`、`utils/deckbuilder.ts`、`utils/sortie-simulator-settings.ts` | **須依 §3.1 核對（P0）＋待實機驗證（P1）** | 除依 §3.1 確認純 `none` 或 `optional` 資料權限與 `PRIVACY.md` 揭露外，亦須實機驗證 Firefox 彈窗攔截與下載行為：特別是出擊模擬器（`sortie-log.ts:1934`）在 `await import('@/utils/sortie-simulator-settings')` 之後才呼叫 `window.open()`，須實測首次點擊（冷載入 chunk、transient user activation 是否失效被擋）以及 URL ≥ 30,000 字元超長備援路徑（開空白頁＋複製 JSON 或下載 `-simulator.json`）。 |
| **待合入功能：開場節點字母辨識** | `wip/point-layer-ocr`（`docs/completion-plan.md` §4.11） | **相容（備忘）** | 在 `world: "MAIN"` 直接讀 `PIXI.utils.TextureCache`，不需 Xray 解包；階段 0 測 `MessageChannel` 時一併驗證雙向（bridge → MAIN）傳遞。 |

---

## 6. AMO 檢查門檻與可重現發版程序

### 6.1 可重現的 `addons-linter` 檢查（取代單純次數推測）

1. **單檔解析上限（5 MB）**：依 `mozilla/addons-linter` 原始碼 `src/const.js`，linter 單檔解析上限為 **5 MB**（`5 * 1024 * 1024` bytes），超過會無法解析而報錯。目前 `.output/firefox-mv3/` 最大單檔為 `chunks/overview-*.js`（約 1.2 MB），遠低於 5 MB；**專案自訂的 `CHUNK_BUDGET_KB = 1200`（1,200 kB）另外獨立保留**（見 `docs/engineering/bundle.md`）。
2. **動態執行檢查**：全專案（含 `lzma_worker.js`）實測 `eval`、`new Function`、`document.write` 皆為 **0 處**。
3. **DOM 注入與安全審查（以固定版本報告＋情境分類為準）**：
   - 單純統計 `innerHTML` 出現次數（目前約 246 處）無法預測人工審查結果。
   - **檢查做法**：固定一個明確版本的 `addons-linter`（例如記錄於驗證報告或 dev tooling 指令，如 `npx addons-linter@<pinned-version> .output/firefox-mv3 --output json`），完整保存每次驗證的實際 `errors`、`warnings`、`notices` 報告。
   - **依注入情境核對資料處理**，而非只看呼叫點數量：
     - **HTML 本文**：來自封包（提督名、艦隊名、裝備／艦名）與匯入檔的文字均經 `esc()` 跳脫。
     - **HTML 屬性**：屬性值均加雙引號且經 `esc()` 跳脫（含 `title`、`alt`、`data-*`）。
     - **URL 情境**：所有 `href`／`window.open` 來源皆為硬編常數網域或安全編碼（`encodeURIComponent`／`encodeURI`／`btoa`），不拼接不可信 scheme（防 `javascript:`）。
     - **內嵌腳本情境**：特別核對 `entrypoints/overview/viewer-html.ts`（組裝獨立離線 HTML 檔）與 `entrypoints/theater.content.ts`（注入第三方 DMM 頁面之 Shadow DOM），確認無未跳脫的 `</script>` 閉合或外部字串拼接。

### 6.2 `sources.zip` 打包與可重現建置驗證

依 [Mozilla 原始碼提交要求](https://extensionworkshop.com/documentation/publish/source-code-submission/)，經 TypeScript／Vite／Rolldown 打包與壓縮的擴充必須隨附原始碼與可重現建置說明：

- **產生方式**：`npx wxt zip -b firefox --mv3` 會同步產出 `fleet-chronometer-<version>-firefox.zip` 與 `fleet-chronometer-<version>-sources.zip`。
- **排除清單**：在 `wxt.config.ts` 的 `zip.excludeSources` 明確排除非建置必要或不得散布的檔案（`tools/*/.cache/**`、`.preview/**`、`.site/**`、`samples/**` 等），同時保留 `package.json`、`package-lock.json` 與全部建置所需原始碼。
- **重建與逐檔比對程序（每次發版前必跑）**：
  1. 明確記錄實際驗證通過的 **Node 版本與 npm 版本**（寫進 AMO Reviewer Notes）。
  2. 在乾淨暫存目錄解壓 `*-sources.zip`，執行 `npm ci && npm run build:firefox`。
  3. 將乾淨目錄建出的 `.output/firefox-mv3/` 與待上傳 `*-firefox.zip` 解壓後的目錄做**逐檔清單與內容比對**（例如 `diff -rq` 或逐檔 SHA-256 比對），確認檔案清單與內容 100% 一致，不留隱性本機依賴或環境差異。

### 6.3 發布管道選項

| 管道 | 優點 | 代價 |
|---|---|---|
| **AMO Listed（公開上架）** | 使用者一鍵安裝、自動更新、產品網站可放正式 Firefox 連結 | 審查較嚴（含 §3.1 資料流核對、`addons-linter` 人工審查與 `sources.zip` 重建驗證）；每次發版多一個商店審核週期 |
| **AMO Unlisted（簽署 XPI、自行散佈）** | 可安裝於正式版 Firefox；透過 GitHub Releases 發布 | 仍須遵守 AMO 政策（含 `data_collection_permissions`、私密瀏覽規則與必要原始碼審查）；自動更新需另維護 `update_url` JSON |
| **本機暫時載入（`about:debugging`）** | 零上架流程 | 關閉 Firefox 即卸載，**無法用於跨瀏覽器重啟持久性測試**，僅限開發除錯 |

---

## 7. 分階段實作與驗收計畫

### 階段 0：政策定調與本機風險重現（不動正式功能）

目標：先在真實 Firefox（**同時涵蓋 Firefox 140 ESR 與現行正式版**）把不確定性全數收斂，再決定階段 2 要改多少。

1. **完成 §3.1 AMO 資料流與政策核對**：決定 `hq: row.nickname` 外送處置、採純 `required: ['none']` 或 `required: ['none']`＋`optional` 選用資料權限、`PRIVACY.md` 補充條文，以及首版以 `incognito: 'not_allowed'` 排除私密瀏覽。
2. **建立階段 0 專用的本機獨立測試包（不進正式產物）**：
   - 正式建置的 `bridge`／`interceptor` 僅注入 `*://*.kancolle-server.com/*`，`entrypoints/popup/main.ts` 會以 `GAME_PAGE_MATCHES`（DMM 網址規則）過濾分頁，而 `entrypoints/theater.content.ts:493` 在處理子框轉發的 Esc 離開訊息時亦會驗證 `isGameFrameOrigin(e.origin)`（只認 `kancolle-server.com`）；直接載入正式產物開本機頁走不到擷取、首次授權與 Esc 轉發。
   - 因此階段 0 建置一份**獨立測試包**（與正式建置隔離，完全保留正式包的 `matches`、`optional_host_permissions` 與 `isGameFrameOrigin` 契約，不動 `tests/manifest.test.ts`），並以兩個不同本機 origin 架設合成頁模擬真實跨源結構：
     - **頂層頁（模擬 DMM）**：`http://127.0.0.1:<portA>/`（放入測試包限定之 `optional_host_permissions` 與測試用 `GAME_PAGE_MATCHES`），內嵌跨源子框。
     - **跨源子框（模擬遊戲框）**：`http://localhost:<portB>/`（放入測試包限定之 `bridge`／`interceptor` `matches`，並**僅於測試包**將此本機子框 origin 納入劇場模式的 `isGameFrameOrigin` 驗證條件），掛假 `window.axios` 與合成 `<canvas>`。
3. **端對端驗證 `MessageChannel` 跨 world 通道到 `db.events`（並區分主線與雙向探針）**：
   - **主線產品通道（MAIN → bridge，現行 `utils/main-channel.ts` 契約）**：在本機雙 origin 合成頁觸發假 `window.axios` 送出帶假 `api_token`／`api_verno` 的合成 `kcsapi` 回應，驗證 `interceptor`（MAIN）⇄ `bridge`（ISOLATED）握手成立、`e.source === window` 通過、封包經 `MessagePort` 送達 background，且 **`db.events` 實際寫入該筆合成事件、`postProcessState === 'done'`、請求欄位已剔除 `api_token`／`api_verno`**。
   - **雙向 `MessagePort` 測試探針（僅限階段 0 測試包）**：另以獨立測試探針驗證 bridge → MAIN 反向 `port.postMessage` 是否在 Firefox Xray Vision 下正常運作（供未來 `wip/point-layer-ocr` 參考，不變更現行正式產品通道方向）。
4. **實測重現 Popup `permissions.request()` 行為**：
   - 在 **Firefox 140 ESR 與現行正式版**開啟本機頂層頁，實際走過 `entrypoints/popup/main.ts` 的 `startTheater()`（未授權 → 點擊授權 → 觀察 popup 是否關閉）與拍照鈕流程，據實測結果決定是否需要背景頁接手機制。
5. **實測視窗、截圖、剪貼簿與外部工具開窗**：
   - 驗證面板彈窗 `370 × 850` 與 `fitPanelInnerWidth()`、三語字體排版、獨立視窗 `windows.create({ tabId, type: 'popup' })` 與 `tabs.move` 移回、`bridge` 讀 `<canvas>`、`ClipboardItem` 寫 PNG、`activeTab`＋`captureVisibleTab`。
   - 驗證情報總括各外部工具按鈕，特別是**出擊模擬器首次點擊（冷載入 `await import('@/utils/sortie-simulator-settings')` 後 `window.open()`）**是否會被 Firefox 彈窗封鎖器攔截，以及 URL ≥ 30,000 字元的超長備援流程（開空白頁＋複製 JSON 或下載 `-simulator.json`）。
6. **建立 `addons-linter` 固定版本基線**：對正式建置 `.output/firefox-mv3/` 跑 `npx addons-linter@<版本> .output/firefox-mv3`，存下完整報告並依 §6.1 四種情境逐類盤點。

### 階段 1：建置設定、Manifest 與自動化測試把關

1. **`wxt.config.ts`**：
   - `manifest` 改為 `manifest: ({ browser }) => ({ ... })`，僅於 `browser === 'firefox'` 加入 `browser_specific_settings.gecko`（定案之 `id`、`strict_min_version: '140.0'`、依 §3.1 定案之 `data_collection_permissions`）與 `incognito: 'not_allowed'`。
   - 補上 `zip.excludeSources` 規則。
2. **`package.json`**：
   - 將 `dev:firefox`、`build:firefox`、`zip:firefox` 改為明確帶 `--mv3`。
3. **Manifest 自動化測試**：
   - 新增或擴充 manifest 測試，驗證 `.output/firefox-mv3/manifest.json`：`manifest_version === 3`、`background.scripts` 為 `['background.js']`、`host_permissions` 為空、`optional_host_permissions` 等於 `GAME_PAGE_MATCHES`、`incognito === 'not_allowed'`、`bridge`／`interceptor`（含 `world: 'MAIN'`）完整、`browser_specific_settings.gecko` 欄位正確、無產物超過 `CHUNK_BUDGET_KB`（同時遠低於 AMO 5 MB 解析上限）。

### 階段 2：核心缺口補齊與 Firefox 相容性修正

1. **補齊跨瀏覽器重啟的鬧鐘還原（P0）**：
   - **持久化來源（零 DB schema 升版）**：在 `db.meta` 新增一列純排程記錄（例如 `key: 'alarm-schedule'`，加入 `DatabaseMetaRow`，與 `game-page`／`cond-phase` 相同——不參與投影、不引用 eventId、不進備份、備份還原的乾淨環境判定略過它）。所有鬧鐘的建立、更新、清除與觸發同步寫回該列，保留每筆鬧鐘的**原訂絕對觸發時間 `when`（epoch ms）與分類識別**，不依賴會被裁剪的 `db.events` 或缺席的 `ndock` 快照：
     - **遠征**：記錄 `deckId`、`completeAt` 與原訂 `when = completeAt - EARLY_MS`，續用 `db.notified` 去重。
     - **入渠**：在 `api_req_nyukyo/start` 首次寫入即鎖定原訂絕對時間（以 `event.ts + ndockMs` 計算，不於重啟時重算 `Date.now() + ndockMs` 造成延後）；後續收到 `api_get_member/ndock` 或 `api_port/port` 時以伺服器 `api_complete_time` 覆寫校正；`speedchange`、空渠或鬧鐘觸發時自該列移除。
     - **士氣**：保存 `planCondAlarms()` 算出的原訂絕對時刻 `when`；重排士氣鬧鐘或觸發時同步更新／移除。
   - **以 `db.meta['alarm-schedule']` 為單一權威來源（中途失敗可自我校正）**：
     - 每次異動一律先寫入 `db.meta['alarm-schedule']` 成功，再呼叫 `browser.alarms.create`／`clear`。
     - 若 IndexedDB 寫入成功，但瀏覽器鬧鐘建立或取消中途失敗，下一次還原、重試或瀏覽器重啟時一律以 `db.meta['alarm-schedule']` 對照 `browser.alarms.getAll()` 做完整對帳校正（補建缺少或 `scheduledTime` 不符的鬧鐘、清除多餘殘留的鬧鐘）。
   - **缺資料與離線期間到期的處理規則**：
     - **缺資料**（例如舊版升級後首次重啟、`db.meta['alarm-schedule']` 尚未存在）：保守檢查 `db.snapshot['api_port/port']` 中具明確伺服器絕對時間且仍在未來的遠征／入渠，**並須一併掃描 `port.eventId` 之後仍保留在 `db.events` 的已知變更事件（`api_req_nyukyo/speedchange`、`api_req_mission/return_instruction`、`api_get_member/ndock` 等），扣除已被高速修復、空渠或強制回港取消的項目，避免復活舊鬧鐘**；缺乏原訂絕對時間的項目不猜補。
     - **離線期間已到期（`when <= now`）**：
       - 遠征：比對 `db.notified.get(deckId)?.completeAt === completeAt`——已發過直接清除排程；未發過則先寫入 `db.notified`、自排程移除，再補發一次完成通知。
       - 入渠：排程仍在即代表尚未觸發，先自排程移除再立即補發一次修理完成通知（寧可漏發不重發）。
       - 士氣：先自排程移除；是否在離線過期時補發（或設合理時效窗，避免隔日開瀏覽器才收到昨晚的疲勞回復通知）於實作前明定並寫入測試。
     - **仍在未來（`when > now`）**：與 `browser.alarms.getAll()` 對帳，缺少或 `scheduledTime` 與原訂 `when` 不符時，以原訂 `when` 重建。
   - **併入既有 recovery／ingestion 順序控制與 `onAlarm` 競態防護**：
     - 擴充 `BackgroundIngestionLifecycle`（`utils/background-ingestion-lifecycle.ts`），讓鬧鐘還原掛在同一條序列化 promise queue 上，順序固定為：**`recoverPendingPostProcessing()` → 鬧鐘還原 → 後續新 `ingest()`**。
     - `browser.runtime.onStartup`（與原地更新的 `onInstalled`）一律透過這條 queue 排入還原工作；即使啟動當下同時抵達新的 `api_port/port` 或 `api_req_nyukyo/speedchange` 封包，兩者嚴格序列化，**絕不會以舊排程覆蓋新封包剛寫入的排程**。
     - **`onAlarm` 競態防護**：`browser.alarms.onAlarm` 處理器亦排入同一條順序控制（或於存取 `db.meta['alarm-schedule']` 時嚴格比對 **`a.name` 與 `a.scheduledTime`（對照排程中的 `when`）**）。同名鬧鐘剛重排成新時刻而舊觸發晚到時，因 `scheduledTime` 與現行排程不符，直接忽略——**不移除新排程，也不發出舊通知**。
   - **自動化單元測試（Vitest）**：覆蓋原訂絕對時間保留（入渠不延後）、`db.meta` 寫入成功但 `alarms.create`/`clear` 失敗後的對帳校正、舊版母港快照回退扣除後續高速修復／強制回港、離線期間到期補發與去重、`onAlarm` 同名舊觸發晚到不誤刪新排程且不發舊通知，以及「啟動還原與新封包同時進入 queue 時不以舊覆新」。
2. **依階段 0 重現結果處置 Popup 授權（P1）**：
   - 若 140 ESR 或正式版確認 popup 會在授權當下關閉，才引入 `background.ts` 監聽 `browser.permissions.onAdded` 接手註冊與切換；且必須滿足 §5 列出的五項邊界條件（手勢同步呼叫、拒絕清理、分頁切換／關閉防護、已授權不觸發 `onAdded` 仍正常、切換訊息去重只執行一次）。
   - 若實測兩版均不會異常中斷，則不增寫多餘的背景狀態機，僅保留現有流程。
3. **依階段 0 實測微調視窗／截圖／剪貼簿／外部工具開窗**（若模擬器跨 `await import()` 被 Firefox 攔截彈窗，改為點擊同步開啟或預先載入策略），並順手移除 `entrypoints/popup/main.ts` 多餘的 `css: []`（P3）。
4. **依 §3.1 與 §6.1 補齊揭露、選用資料權限與跳脫核對**：更新 `PRIVACY.md`；若 §3.1 採 `required: ['none']`＋`optional` 選用資料權限，補上外部工具點擊前之權限檢查與拒絕／撤銷防護；修補任何在情境盤點中發現的跳脫疏漏。

### 階段 3：分情境持久性驗證與 Live 遊戲驗收

> **持久性測試安裝方式要求**：依 [Mozilla 持久性與重啟測試指引](https://extensionworkshop.com/documentation/develop/testing-persistent-and-restart-features/)，凡涉及瀏覽器重啟或原地更新的驗收，**不得只使用 `about:debugging` 暫時載入**（重啟即卸載）；須以可跨重啟保留的安裝方式執行（例如固定 profile 搭配 Dev Edition／Nightly 暫關簽署驗證安裝，或使用 AMO Unlisted 簽署測試包）。

#### 3.1 背景生命週期四情境分開驗收（必測）

> **為何拆開 A1 與 A2**：依 [MDN 背景事件頁規格](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Background_scripts)，Firefox 事件頁會等**所有可見擴充頁與開啟中的 `runtime.Port` 關閉後**才自然卸載；現行 `bridge.content.ts` 會在遊戲框存續期間維持 `PORT_MUTE` 與 `PORT_GAME_FRAME` 長連線，因此「自然閒置卸載」與「遊戲框仍在時的背景中斷」對應不同情境，必須分開驗證。

1. **情境 A1：自然閒置卸載與喚醒**
   - 關閉所有可見擴充頁（panel／overview／popup）以及含 `bridge` 的遊戲分頁（確認所有 `runtime.Port` 均已關閉），等待並於 `about:debugging` 確認背景事件頁確實自然卸載（stopped）：
     - [ ] 透過開啟 popup／panel、抵達已排程鬧鐘時刻、或重新開啟遊戲分頁喚醒背景頁，擴充狀態、偏好與既有鬧鐘運作正常。
2. **情境 A2：遊戲框仍在時的可控背景中斷與重連**
   - 維持遊戲頁與面板開啟，透過 `about:debugging` 手動終止（Terminate）或可控中斷讓背景事件頁中止：
     - [ ] `bridge` 的 `PORT_MUTE` 與 `PORT_GAME_FRAME` 自動重連成功，靜音控制恢復生效。
     - [ ] 擷取健康度由 `bridge` 重連後正確回填並廣播到面板。
     - [ ] 寫入中途通道中斷觸發 `bridge` 重試時，同一 `captureId` 僅寫入一筆 raw event、不重複投影或通知。
3. **情境 B：瀏覽器完整重啟**
   - 先建立未到期的遠征、入渠（含剛開始入渠尚無 `ndock` 快照與已有 `api_complete_time` 兩種）與士氣鬧鐘，完全關閉並重啟 Firefox（**不重新開啟或登入遊戲，不收新母港封包**）：
     - [ ] 啟動後 `browser.alarms.getAll()` 以原訂絕對時間還原未到期鬧鐘（入渠時間未延後）。
     - [ ] 抵達預定時刻時，遠征、入渠與士氣系統通知準時發出，且離線前已發過的不重複發送；離線期間到期的項目依 §7 階段 2.1 規則處理。
     - [ ] 啟動當下同時送入新封包時，還原與新封包依序執行，不以舊排程覆蓋新排程；同名鬧鐘重排後舊 `onAlarm` 晚到時比對 `name`＋`scheduledTime` 忽略，不移除新排程、不發舊通知。
     - [ ] `db.meta['alarm-schedule']` 寫入成功但瀏覽器鬧鐘 API 曾失敗（或被外部清除）時，重啟／重試以 `db.meta` 為準完成對帳校正。
     - [ ] 既有 IndexedDB 資料（艦隊、出擊、資源、設定）完整保留。
4. **情境 C：同一 profile 原地更新（Upgrade）**
   - 將版本號遞增建出新版並在同一 profile 原地安裝覆蓋：
     - [ ] 內部 UUID 未變、既有 IndexedDB 資料完整保留且可正常讀寫。
     - [ ] 舊版升級後首次重啟（尚無 `db.meta['alarm-schedule']`）走母港快照回退時，正確扣除後續已記錄之高速修復／強制回港事件，不復活舊鬧鐘。
     - [ ] 已授權的 `optional_host_permissions` 與動態註冊的劇場腳本維持有效。
   - 另驗證「解除安裝再重裝／跨 profile」走備份 JSON 還原流程可完整復原。

#### 3.2 自動化與建置可重現檢查

- [ ] `npm run check`（型別檢查、全部 Vitest、Chrome 正式建置）通過。
- [ ] `npm run build:firefox` 與 Firefox manifest 測試通過。
- [ ] 固定版本 `addons-linter` 檢查 0 error，保留報告。
- [ ] 在乾淨環境以指定 Node／npm 版本解壓 `*-sources.zip` 重建，與 `*-firefox.zip` 逐檔比對完全一致。

#### 3.3 開發者 Firefox Live 遊戲驗證清單（由開發者親自操作）

- [ ] 私密視窗確認擴充被 `incognito: 'not_allowed'` 排除、無法運作且不落盤。
- [ ] 安裝權限頁僅見 `kancolle-server.com` 靜態注入，尚未授予 `dmm.com`。
- [ ] 登入艦これ進母港：面板即時更新、擷取健康度正常。
- [ ] 出擊與遠征：出擊紀錄、戰鬥預測與系統通知正常；關閉分頁／F5 觸發 `beforeunload` 確認框。
- [ ] 首次授權（拒絕一次再同意一次）與再次點擊「視窗適應」／「獨立視窗」：不重整遊戲、不雙重切換、Esc 與工具列 ✕ 正常還原／移回原視窗。
- [ ] 遊戲靜音：popup 與工具列切換正常，F5 後維持狀態。
- [ ] 拍照與編成寫真：popup 拍照裁切正確；面板編成寫真逐艦擷取、下載 PNG 與複製到剪貼簿正常。
- [ ] 擴充內外部工具跳轉（重播、制空、編成圖、模擬器）：含出擊模擬器首次冷載入點擊與超長 URL（≥ 30,000 字元）備援均正常不被擋；若採 `optional` 選用資料權限，另驗收拒絕或於 `about:addons` 撤銷後不會開啟帶資料的 URL。
- [ ] 離線 `viewer.html`（獨立驗收，與擴充權限分開）：確認其頁面揭露文案與 §3.1 所選行為（一鍵帶入／點擊確認／改為本機複製）一致。
- [ ] Chrome 匯出備份 JSON → 乾淨 Firefox 還原成功；Firefox 匯出 → 乾淨 Chrome 還原成功；無 FSA 時顯示正確降級提示。
- [ ] 三語與亮／暗主題切換，面板 7 艘單行編成無裁切、總括無破版。

### 階段 4：上架準備與文件／網站更新（視發布決定）

- 準備 AMO 商店頁三語文案、截圖、隱私權連結與 Reviewer Notes（含資料流說明、DOM 跳脫慣例、精確 Node／npm 版本與重建指令）。
- 更新 `PRIVACY.md`、`site/content.ts`、`docs/engineering/`（`capture.md`、`game-page.md`、`bundle.md`）與 `docs/structure.html`。

---

## 8. 開工前待開發者決定的事項

1. **AMO 資料權限路線與重播暱稱（`hq`）處置**：依 §3.1 核對結果，決定走「純 `required: ['none']`」或「`required: ['none']`＋`optional` 選用資料權限」，並決定開啟 KC3Kai Battleplayer 時是否保留 `hq: row.nickname`（注意：即使移除 `hq`，其餘戰鬥與編成資料仍須獨立分類）。
2. **離線 `viewer.html` 揭露與操作方式**：決定獨立檔案 `viewer.html` 要保留一鍵帶入第三方網址（加明確揭露）、增加點擊前確認，還是改為僅提供本機複製＋開啟空白重播頁。
3. **離線過期士氣通知策略**：瀏覽器重啟還原鬧鐘時，已在離線期間到期的士氣回復／給糧通知，要立即補發、設時效上限內補發，還是只補發遠征與入渠、過期士氣直接略過？
4. **私密瀏覽邊界**：確認首版是否在 Firefox manifest 設 `incognito: 'not_allowed'` 明確排除私密視窗。
5. **發布目標與 Gecko Extension ID**：決定走 AMO Listed、AMO Unlisted 或先僅做本機版本，並定案固定 Gecko ID 字串。
6. **建置納管範圍**：決定 `build:firefox` 與 Firefox manifest 測試是否併入 `npm run check`（pre-commit hook），或維持獨立命令 `npm run check:firefox`。

---

## 9. 參考依據

- **專案內部**：`wxt.config.ts`、`package.json`、`tests/manifest.test.ts`、`PRIVACY.md`、`entrypoints/background.ts`、`entrypoints/popup/main.ts`、`entrypoints/bridge.content.ts`、`entrypoints/interceptor.content.ts`、`entrypoints/theater.content.ts`、`entrypoints/overview/fsa.ts`、`entrypoints/overview/viewer-html.ts`、`entrypoints/overview/sections/sortie-log.ts`、`entrypoints/overview/sections/fleet-overview.ts`、`entrypoints/overview/sections/llm.ts`、`utils/background-ingestion-lifecycle.ts`、`utils/cond-alarms.ts`、`utils/db.ts`、`utils/replay.ts`、`utils/deckbuilder.ts`、`utils/sortie-simulator-settings.ts`、`utils/runtime-reply.ts`、`docs/capture-contingency.md`、`docs/engineering/game-page.md`、`docs/engineering/bundle.md`。
- **外部規格與原始碼**：
  - Mozilla Add-on Policies（Data Collection & Transmission Disclosure / Private Browsing）：`https://extensionworkshop.com/documentation/publish/add-on-policies/#data-collection-and-transmission-disclosure-and-control`
  - Mozilla Extension Workshop：Built-in Data Consent 與選用資料權限（`https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#optional-data`）、Source Code Submission Policy（`https://extensionworkshop.com/documentation/publish/source-code-submission/`）、Testing Persistent and Restart Features（`https://extensionworkshop.com/documentation/develop/testing-persistent-and-restart-features/`）
  - Mozilla `addons-linter` 常數（5 MB 單檔解析上限）：`https://raw.githubusercontent.com/mozilla/addons-linter/master/src/const.js`
  - Gecko `scripting.registerContentScripts` 檢查：`https://raw.githubusercontent.com/mozilla/gecko-dev/master/toolkit/components/extensions/parent/ext-scripting.js`
  - Mozilla Bug 1432083（Popup `permissions.request()`）：`https://bugzilla.mozilla.org/show_bug.cgi?id=1432083`
  - MDN WebExtensions：`Background_scripts`（事件頁卸載條件）、`alarms`（Firefox 不跨瀏覽器重啟保留）、`manifest.json/incognito`、`permissions/request`、`content_scripts`（`world: "MAIN"` 自 Firefox 128 支援）、`browser_specific_settings.gecko`、`windows.create`、`tabs.move`、`tabs.captureVisibleTab`、`User_activation#transient_activation`。
