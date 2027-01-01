# 第三方開源資源聲明 (Third-Party Notices)

本專案使用或參照了以下第三方開源資源。相關檔案／邏輯的授權歸屬於各原作者，
以下一併列出出處與授權條款。

> **本專案自身授權**：程式碼採 MIT License，詳見根目錄 `LICENSE`；
> `public/icons/`／`public/icon/`／`tools/app-icon/` 的原創圖示與 App icon
> **不含在 MIT 授權範圍內**，另採版權所有、不開放複製散布，詳見根目錄
> `ASSETS-LICENSE`。
>
> **`samples/` 內的截圖與參考圖非本專案資產**：遊戲畫面截圖（如
> `Fleet_formation.png`／`ships.png`／`equips.png`／`kanmusu_filter.png`／
> 其他開發參考圖等）版權屬 DMM／Kadokawa Games（艦隊これくしょん
> -艦これ-）；`KC3kai_sortie_log.png` 為 KC3Kai 專案介面截圖（供設計對照）；
> 這些僅作為開發期參照與文件說明使用，本專案不主張、也未曾主張其著作權。

---

## 1. 遠征需求資料 (Expedition requirement data)

- **用途**：`utils/expedition-data.ts` 的遠征成功／大成功條件、報酬資料。
- **來源**：poi-plugin-expedition — https://github.com/poooi/plugin-expedition
- **授權**：MIT License
- **版權**：Copyright (c) 2015 Yudachi
- **補充來源（2026-08-03）**：id 41–46／103–105／112–115／131–133／141–142（poi 資料自
  2018 年後未再更新、缺這批遠征）的出擊條件，轉寫自 ElectronicObserver 的
  `MissionClearCondition.cs`——https://github.com/andanteyk/ElectronicObserver ，
  MIT License，Copyright (c) 2014 Andante。這批項目的實際收益數字
  （`reward_fuel/bullet/steel/alum`）取自 wikiwiki.jp/kancolle/遠征（日文「艦隊これくしょん
  -艦これ- 攻略 Wiki*」）的詳細一覧表，事實性數值（遊戲內建機制數字，非著作權標的），
  與 `samples/start2-master.json` 的 `api_win_item1/2`／`api_win_mat_level`（封包事實）
  逐筆交叉比對一致；`reward_items` 的道具種類同樣直接取自封包 `api_win_item1/2`。
  id 43 之護衛艦隊 OR 條件與護衛空母判定（`api_tais`）另與 logbook-kai（https://github.com/sanaehirotaka/logbook-kai ，
  MIT License）`MissionCondition.java` 及 `logbook/mission/7/43.json` 交叉比對後以 clean-room 實作。
  id 301／302（活動支援遠征）之出擊條件與零收益皆為封包事實，未使用外部資料。

## 1b. 遠征資源加成（大発動艇系裝備）機制數值

- **用途**：`utils/expedition-bonus.ts` 的裝備加成率表與公式（`遠征資源加成`功能，
  2026-08-03 新增）。
- **來源**：wikiwiki.jp/kancolle/遠征（`#daihatsu` 節）與 wikiwiki.jp/kancolle/特大発動艇
  （`#bonus` 節），直接讀取原始 HTML 逐字核對，非摘要轉述。
- **性質**：遊戲機制數值（裝備加成百分比、公式），屬事實性資訊非著作權標的，記錄來源供
  日後校對，非授權義務。

## 1c. 跨艦移裝、資材快照與工廠配方封包

- **用途**：
  - `utils/state.ts` 的 `api_req_kaisou/slot_deprive` 讀取 `api_ship_data.api_set_ship` 與 `api_ship_data.api_unset_ship`，同步裝入與卸下裝備的兩艘艦。
  - `utils/state.ts` 與 `utils/resource-capture.ts` 解析 `api_get_member/material` 的頂層 `{ api_id: 1–8, api_value }[]` 結構；`utils/state.ts` 讀取 `api_req_kousyou/createitem` 請求欄位 `api_item1`–`api_item4`（搭配 wikiwiki「開発」失敗不耗開發資材規則）與 `api_req_kousyou/remodel_slotlist`／`remodel_slotlist_detail` 的資源及資材需求欄位。
  - `utils/quest-observed.ts` 解析 `api_req_quest/clearitemget` 的 `api_select_no`、`api_material` 與 `api_bounus`（`api_type === 1`、`api_item.api_id` 5–8 對應高速建造材～改修資材）；`utils/item-use-capture.ts` 解析 `api_req_member/itemuse` 的 `api_caution_flag`、`api_material` 與 `api_getitem`（僅參考 KC3Kai `Kcsapi.js` 與 ElectronicObserver `apilist.txt` 欄位與語意）。
- **來源**：
  - KC3Kai [`src/library/modules/Kcsapi.js`](https://github.com/KC3Kai/KC3Kai/blob/master/src/library/modules/Kcsapi.js)（MIT License）
  - ElectronicObserver [`ElectronicObserver/Data/MaterialData.cs`](https://github.com/andanteyk/ElectronicObserver/blob/master/ElectronicObserver/Data/MaterialData.cs)、[`ElectronicObserver/Data/DevelopmentData.cs`](https://github.com/andanteyk/ElectronicObserver/blob/master/ElectronicObserver/Data/DevelopmentData.cs) 與 [`apilist.txt`](https://github.com/andanteyk/ElectronicObserver/blob/master/ElectronicObserver/Other/Information/apilist.txt)（MIT License）
  - poi [`views/redux/info/resources.ts`](https://github.com/poooi/poi/blob/master/views/redux/info/resources.ts)（MIT License）
  - 僅參考封包欄位與語意，依 clean-room 獨立實作。

## 2. 戰鬥預測邏輯 (Battle prediction logic)

- **用途**：`utils/battle.ts` 的戰鬥階段重放與勝利判定（rank）邏輯，
  為參照其公開演算法重新實作（clean-room re-implementation, *inspired by* KC3Kai），
  並非原始碼逐字複製。
- **來源**：KC3Kai — https://github.com/KC3Kai/KC3Kai
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2026 dragonjet

## 3. 裝備／資源圖示 (Equipment & resource icons) — 本專案原創，非第三方

`public/icons/equipment/*.svg`（檔名即 `api_slotitem.api_type[3]` 的 icon id，1–60）與
`public/icons/resource/*.svg`（燃/彈/鋼/鋁 及四種消耗資材）**為本專案自行繪製的向量圖，
不含任何第三方美術資產**，故不受第三方授權拘束；此節僅為記錄設計來源與參照，非授權義務。

- **設計藍本**：遊戲原圖的**構圖概念**（如大口径主砲＝大和級 46cm 三連装砲塔俯視、
  艦載機依真實機體輪廓＋右下角機種徽章），由本專案重新以幾何圖形描述，
  **非描圖（tracing）亦非任何既有圖示的改作**。
- **配色依據**：各裝備主色取自遊戲的既有色彩慣例（如主砲依口徑由 `#ff8080`→`#ff4040`→`#ff0000`、
  艦載機機身統一綠、徽章依機種著色）。色彩慣例屬事實性資訊，不構成著作權標的。
- **現行資產**：圖示由本專案以幾何圖形重新繪製為 SVG；icon id 的語意只依遊戲 API
  master 資料確認，不散布第三方圖示檔案。

---

## 4. 艦娘官方登場日資料 (Ship release dates)

- **用途**：`utils/ship-debut-data.ts`（由 `tools/ship-debut/generate.py` 從
  `samples/ship-debut-dates.json` 產生）——「艦娘全覽」顯示官方實裝日，並作為玩家
  手填「打撈上任日」的下限驗證。
- **性質**：**日期屬事實性資訊**（某艦於某日實裝），非著作權標的；資料由本專案維護者
  參照官方公告與公開図鑑資料自行彙整成表，**未複製任何第三方資料庫的檔案或結構**。
- **交叉驗證**：彙整結果與遊戲自身 `api_start2/getData` 的 `api_sortno`（図鑑番号）
  比對一致（番号 1–10 ＝長門/陸奥/伊勢/日向/雪風/赤城/加賀/蒼龍/飛龍/島風），
  兩個獨立來源互相印證。
- **註**：`samples/start2-master.json` 為遊戲自身回傳的 master 資料（全玩家相同的
  事實性遊戲資料），僅作為開發期驗證 fixture，非第三方著作。

---

## 5. 節點字母對照資料 (Map node letter data)

- **用途**：`utils/map-edge-letters.ts`（由 `tools/map-edges/generate.py` 從
  `tools/map-edges/edges.json` 產生）——出擊紀錄與面板把封包的**路線段（edge）id**
  顯示成攻略圈慣用的節點字母（A／B／…／ZZ）。
- **來源**：KC3Kai `src/data/edges.json` —— https://github.com/KC3Kai/KC3Kai
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2026 dragonjet
- **散布內容**：`tools/map-edges/edges.json` 為原始檔的副本（取得日 2026-07-22）；
  產生物只保留「edge id → 終點字母」，**已捨棄原檔的起點欄位**。
- **為何非用不可**：字母不在任何遊戲封包裡（封包只給 edge 編號），且編號與字母**沒有可推導的
  關係**（同一字母可對到多條 edge）。因此必須使用上游 edge 對照資料；沒有對照的海域顯示
  原始編號，不從編號推算字母（見 `utils/map-node-letters.ts`）。
- **更新方式**：重新下載上游 `edges.json` 覆蓋 `tools/map-edges/edges.json` 後重跑產生器；
  新活動海域在上游更新前會顯示原始編號，UI 已明講原因。

---

## 5c. 海域節點座標與路線 (Map spot coordinates & routes)

- **用途**：`utils/map-spots.ts`（由 `tools/map-spots/generate.py` 從 `tools/map-spots/map.json`
  產生）——情報總括「常規導航」以遊戲畫面座標畫出節點、出擊點與路線。
- **來源**：poi `fcd/map.json` —— https://github.com/poooi/poi （該檔由遊戲地圖資源
  `kcs2/resources/map/<area>/<no>_info.json` 的 spots 抽出）
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2021 poi contributors
- **散布內容**：`tools/map-spots/map.json` 為原始檔的副本（取得日 2026-10-21，上游最後更新
  2026-07-27）；產生物只收常規海域（world < 10），捨棄開放出擊點的虛擬路線。
- **交叉比對**：產生器逐筆比對 route id → 終點與 KC3Kai `edges.json`（§5），37 張常規海域
  全數一致；唯一差異 7-4 route 3 的起點，以 wikiwiki 7-4 分岐表（出撃→A／C）判定 poi 正確。

## 5c-2. 遊戲內節點字母補齊 (In-game node letters from map resources)

- **用途**：`utils/map-resource.ts`——從遊戲載入的地圖資源 `_info*.json` 合併 `spots`／`labels`，以座標配對補出
  新活動中途開放節點的字母。
- **方法來源**：poi `fcd/gen-map.js` 的 `extract()`／`gameLabels()`／`assignLabels()`／`mergeNearby()`
  —— https://github.com/poooi/poi
- **授權**：MIT License；Copyright (c) 2015-2021 poi contributors
- **使用方式**：只參考配對方法（終點座標合併、標籤與節點距離門檻與由近到遠取用），依 clean-room 重寫，不複製程式碼。
- **測試資料**：`samples/map-info/` 為 KagamiChan/kcs2-mapdata（MIT，Copyright (c) 2018 かがみ）
  —— https://github.com/KagamiChan/kcs2-mapdata `maps/062/` 收錄的遊戲地圖資源原檔副本，未修改，僅供
  `tests/map-resource.test.ts` 驗證，不隨擴充散布。

## 5c-3. 地圖節點字形庫 (Map node glyph library)

- **用途**：`utils/map-glyph-data.ts`（由 `tools/map-glyphs/generate.py` 產生）與 `utils/map-glyph.ts`——新活動開放時，
  辨識只畫在地圖 point 圖層上的開場節點字母。
- **資料來源**：KagamiChan/kcs2-mapdata（MIT License，Copyright (c) 2018 かがみ）收錄的遊戲地圖資源
  —— https://github.com/KagamiChan/kcs2-mapdata 。字形庫只保存字身的二值遮罩（位元打包），不含原圖或 RGBA；
  原圖只存在不進版本庫的 `tools/map-glyphs/.cache/`。`samples/map-glyph/` 為同一來源萃取出的 62 活動遮罩 fixture。
- **名稱監督**：節點名稱取自 KC3Kai `edges.json`（見第 5 節，MIT）。
- **方法來源**：poi `fcd/map-ocr.js` 以 point 圖層辨識初始節點名的做法 —— https://github.com/poooi/poi
  （MIT License；Copyright (c) 2015-2021 poi contributors）。只參考做法，依 clean-room 重寫，不複製程式碼；
  切字、指派與容錯比對的參數為本專案離線實驗的結果（docs/completion-plan.md 4.11）。

## 5d. 常規導航底圖 (Normal map routes base map)

- **用途**：`utils/map-geo-data.ts`（由 `tools/map-geo/generate.py` 產生）——常規導航的陸地與珊瑚礁背景。
- **來源**：Natural Earth 1:10m Land、Minor Islands、Reefs —— https://www.naturalearthdata.com/
- **授權**：公有領域（public domain），無須標示；此處登錄以利追溯。
- **不使用遊戲底圖**：遊戲海域底圖是原創美術，不隨擴充散布。`tools/map-geo/georef.json` 的對位
  參數由 `fit.py` 擬合、`review.py` 目視核對後人工寫入，核對用的遊戲截圖只放在不進版本庫的
  `tools/map-geo/.cache/`。

- **世界地圖選擇**：同一份 Natural Earth 陸地另產生印度洋～太平洋的選擇用底圖（`WORLD_PICKER`）。
  各海域的位置標點（`utils/map-locations.ts`）參考巴哈姆特艦隊 Collection 板〈【心得】海域航海圖考證〉的
  考證座標（地理事實，只取經緯度，不轉載內容）。

## 5e. 常規導航分岐法則 (Normal map branching rules)

- **用途**：`utils/route-rules-data.ts`——常規導航各分岐點的規則。
- **來源**：wikiwiki.jp/kancolle 各海域頁「ルート分岐法則」表、「ルート分岐」頁「分岐点係数と閾値」表
  與「注意すべき艦種表記一覧」。遊戲機制事實的人工轉寫（逐條改寫為結構化條件），不複製頁面文字。
- **出典標示**：wikiwiki 要求轉載分岐法則時標明出典，故常規導航介面在每張圖下方標示
  「分岐法則參考 wikiwiki」並連到該海域頁（介面不寫外部來源名稱的規則，僅此處例外）。
- **版本**：每張圖記錄 wiki 的「ルート分岐法則更新日」與本專案核對日；頁面更新後逐條重新核對。

## 5f. 常規導航到王編成參考 (Normal map boss-route fleets)

- **用途**：`utils/route-suggestions.ts`——常規導航「到王編成參考」各海域的固定編成例。
- **來源**：ぜかまし（https://zekamashi.net/kancolle-kouryaku/ ）各海域攻略頁「ルート固定」段落
  （4-3 為第二個「マップ情報」、4-4 為「ルート情報」），取得日 2026-10-22。
- **性質**：只取遊戲事實——艦種與隻數、路線字母、道中戰數、需求（航速、索敵門檻與分岐點係數、裝備搭載艦數）；
  說明文字、版面與編排皆不取用，介面文案由本專案自行撰寫。產生器 `tools/route-suggest/` 以本機快取抓取
  （請求間隔 2 秒以上，快取不進 git），並以 §5e 的分岐法則逐組推算，把核對結果（一致／另有去向／不符）
  一併記錄；來源與規則不符時保留來源原文意義、不改寫成規則推算的結果。
- **交叉比對**：きとんゲーム（https://kitongame.com/ ）各海域攻略記事，取得日 2026-10-22，只用來比對路線與資料新舊，
  未取用其內容。
- **介面**：依「介面不寫外部來源名稱」的規則，編成參考不標示來源名稱。

## 5g. 常規導航節點資料 (Normal map node data)

- **用途**：`utils/route-nodes-data.ts`——常規導航各節點的敵制空值（介面換算成航空優勢／制空権確保的制空線，並用於
  「到王編成參考」的制空需求）、戰鬥種類、基本經驗值、基地航空隊行動半徑、較難撈到與期間限定的掉落艦、會出現的深海棲艦
  種類（常規導航的艦名搜尋），以及各海域資源點可撿到的道具種類。
- **來源**：wikiwiki.jp/kancolle 各海域頁（`<大區>/<海域>`）的「敵編成」表（出現場所、EXP、出現艦船、敵制空値、半径欄）、
  「ドロップ」表（紅字與藍字標示的艦名）與海域概要的「主な出現アイテム」，取得日 2026-12-05（1-1～1-4、3-3 於 2026-12-19 重抓）；海域頁尚未收錄的年の瀬與 Xmas 2026 期間限定掉落，依 wikiwiki「期間限定ドロップイベント」整理表的節點與艦名、「出撃ドロップ/ログ40」的邂逅回報（2027-01-01 查閱），並對照ぜかまし「通常海域の期間限定ドロップ」（https://zekamashi.net/kancolle-kouryaku/regularmaps-limited-drops/），寫在產生器 `SUPPLEMENTAL_LIMITED`。
- **性質**：只取遊戲事實（節點字母、數值、戰鬥種類用詞、掉落艦名與出現的深海棲艦名換成的艦船 id、道具種類）；
  各編成的艦數、順序、陣形與文字不取用。
  優勢／確保線依同站「航空戦」的門檻（敵 ×1.5、×3）由本專案計算，產生器 `tools/route-nodes/` 逐格核對表上的
  優勢／確保欄與公式一致。以本機快取抓取（請求間隔 15 秒，快取不進 git）。
- **介面**：依「介面不寫外部來源名稱」的規則不標示來源名稱。

## 5a. 通常海域關名與作戰名（英文） (Normal map & operation names)

- **用途**：`utils/map-names.ts`——出擊紀錄「不記錄的海域」選單與任務導覽的海域標示共用的
  大區名與各關名。日文以 start2 `api_mst_mapinfo.api_name`／`api_opetext` 為準；台灣華語由本專案依
  `docs/translation-guidelines.md`「海域與關卡名稱」自行校訂，未使用外部譯文。
- **性質**：英文關名與作戰名是遊戲官方日文名稱的短譯，屬社群共用詞彙，不是單一專案獨有。同一批
  英文名同時見於 KC3Kai TsunDB-webpage、KC3Kai kc3-translations（MIT）、Electronic Observer EN
  翻譯資料、KanColle Wiki（CC BY-SA）等多個獨立專案。單一名稱屬通用名詞與短語（我國著作權法
  第 9 條第 1 項第 3 款「通用之符號、名詞」），本身不受著作權保護。本專案只逐關取用名稱短詞，
  表格結構、欄位與台灣華語譯名皆自行編製，未複製任何來源檔案的編排或其他內容。下列來源僅供
  追溯與致意，不是授權依據。
- **參考來源**（取得日 2026-10-02）：
  - KC3Kai TsunDB-webpage `src/data/mapNames.json` —— https://github.com/KC3Kai/TsunDB-webpage
  - KanColle Wiki（Fandom）Sortie 與 World 7 各關頁面 —— https://kancolle.fandom.com/wiki/Sortie
  - 大區名、2-1、2-2、4-1～4-4、5-6、7-4、7-5 由開發者依 Fandom 提供。
  - 作戰名（英文）：開發者手動查閱較新的 KanColle Wiki（https://en.kancollewiki.net ）提供全
    37 關；英文保留 wiki 慣用偽名，實際地名僅作附註。
- **日文作戰名核對**：wikiwiki.jp/kancolle 各大區頁（鎮守府海域…南西海域）的「作戦名」欄，
  直接讀原始 HTML 逐關比對，與 `api_mst_mapinfo.api_opetext` 37 關全數一致；表中日文仍以
  封包為準。
- **取捨**：兩邊都有時採 KC3Kai；KC3Kai 沒有或其日文關名與遊戲目前不同時採 Fandom／開發者
  提供的名稱。表中日文與 `samples/start2-master.json` 逐關一致，並以 `tests/map-names.test.ts`
  鎖定；遊戲改名後名稱不一致即不顯示譯名。

---

## 5a-2. 歷代活動作戰名與前後段分拆 (Event operation names)

- **用途**：`utils/event-calendar.ts` 的 `EVENT_OPERATIONS`——情報總括「活動資源消耗」清單上的
  各段作戰名（日文原名、英文、台灣華語）與前段／後段的關卡分界（`firstMap`）。
- **性質**：作戰名是遊戲官方名稱與其通用英譯短語，屬事實性名稱，不受著作權保護；本專案只逐筆
  取用名稱與「第幾關起屬後段」這類事實，表格結構與台灣華語譯名由本專案依
  `docs/translation-guidelines.md` 自行編製，未複製任何來源的編排或其他內容。下列來源僅供追溯
  與致意，不是授權依據。
- **參考來源**（取得日 2026-10-04）：
  - 日文作戰名與檔期：艦これ日記～白羊の記録紙～「イベント一覧表」——
    https://kankore-sheep.blog.jp/archives/69942304.html （開發者提供）
  - 前後段名稱與關卡分拆：wikiwiki.jp/kancolle 各活動頁的「前段作戦／後段作戦」標記（直接讀原始
    HTML）；2026夏的分拆與後段名由開發者提供，2021秋前段為通常海域秋刀魚祭由開發者確認。
  - 英文名：KanColle Wiki「Events」頁的 1st／2nd Stage Operations —— https://en.kancollewiki.net/Events
    （CC BY-NC-SA 4.0；頁面由開發者存檔提供）。
  - 假名部分的史料譯名：中文維基百科台灣正體條目名（https://zh.wikipedia.org/zh-tw/ ，取得日 2026-10-04）
    核對鵝卵石行動、火炬行動、諾曼第登陸、納爾維克戰役、威嚇行動、馬來亞海戰、雷伊泰灣海戰，以及
    `utils/map-names.ts` 7-5 的爪哇海海戰；塔薩法朗加（Lunga）海戰由開發者指定。只取用條目名稱。
  - 前段日文名交叉比對：kcwikizh/kcdata `_maparea/*.json`（gh-pages）——
    https://github.com/kcwikizh/kcdata （未標示授權，僅比對名稱）；yukikuri/koubrowser
    `src/common/area_name.ts` —— https://github.com/yukikuri/koubrowser （MIT License）。53–58、61、62 兩邊一致；59、60 採 kcdata 的完整寫法。

---

## 5b. 渦潮燃彈扣減與基地空襲損失種別

- **用途**：`utils/maelstrom.ts`／`utils/maelstrom-data.ts`（渦潮查表＋電探減輕逐艦扣燃彈）；
  `utils/air-raid-lost-kind.ts`（`api_lost_kind` 1–4 文案對照）。
- **來源**：KC3Kai — https://github.com/KC3Kai/KC3Kai
  - 渦潮公式：`src/library/objects/Node.js#reduceFleetRscOnMaelstrom`（clean-room 重寫，
    *inspired by* KC3Kai，非逐字複製）
  - 渦潮比例表：`src/data/fud_weekly.json` 的 `maelstromLoss`（轉寫為 TypeScript 常數表）
  - lost_kind 文案：`Meta.airraiddamage`／遊戲畫面既有四段訊息（事實性語意對照）
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2026 dragonjet
- **限制**：表外渦潮節點不猜不扣；連合艦隊 A／B 兩種電探計算法 KC3Kai 亦未完整處理，
  本專案同樣擱置（出擊中各隊合併計電探、合併扣減）。

---

## 6. 節點類型語意 (Map node event semantics)

- **用途**：`utils/map-node-kind.ts` 把 `api_event_id`／`api_event_kind` 對應成節點類型
  （資源獲得／渦潮／能動分歧／空襲戰／敵連合艦隊…），供出擊紀錄標示節點性質。
- **性質**：對應表描述的是**遊戲 API 的事實性語意**（某欄位的某個值代表哪種節點），
  非著作權標的；本專案自行以 TypeScript 撰寫，**未複製任何原始碼**。
- **參照來源**：航海日誌拡張版（Nishisonic/logbook，fork 自 nekopanda/logbook）的
  `main/logbook/dto/MapCellDto.java` `getNextKind()` —— https://github.com/Nishisonic/logbook
- **授權**：MIT License（`LICENSE.txt`）
- **版權**：Copyright (c) 2014-2015 ヒイラギ／Nekopanda ほか
- **交叉驗證**：`api_event_kind` 的三個值另有本專案樣本的獨立佐證（KC3Kai 匯出的
  `nodes[].desc` 與同一筆 `eventKind` 對得上：6＝空襲、5＝深海聯合艦隊、1＝一般戰鬥）；
  **沒有樣本佐證的值一律不對應**（回 null），見該檔案註解。

---

## 7. LZ-String URI 安全壓縮

- **用途**：`utils/lz-string-uri.ts` 把 KC3Kai battleplayer 可貼上的 JSON 編成
  `#fromLZString=` fragment，讓連合艦隊等較大重播能直接播放。
- **來源**：Pieroxy lz-string 1.4.4——https://github.com/pieroxy/lz-string
  與 KC3Kai kancolle-replay 內建的 `reader/lz-string.js` 同一版。只保留
  `compressToEncodedURIComponent`／`decompressFromEncodedURIComponent`。
- **授權**：WTFPL Version 2
- **版權**：Copyright (c) 2013 Pieroxy

```
DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
Version 2, December 2004

Copyright (C) 2004 Sam Hocevar <sam@hocevar.net>

Everyone is permitted to copy and distribute verbatim or modified
copies of this license document, and changing it is allowed as long
as the name is changed.

DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

0. You just DO WHAT THE FUCK YOU WANT TO.
```

---

## 7b. LZMA-JS（模擬器設定備份壓縮）

- **用途**：`utils/sortie-simulator-settings.ts` 把模擬器可編輯設定編成
  `#backup=` fragment，與 KC3Kai kancolle-replay 的 Backup／分享網址同一契約。
- **來源**：Nathan Rugg lzma-js 2.3.2——https://github.com/LZMA-JS/LZMA-JS
  （npm 套件 `lzma`）。
- **授權**：MIT License
- **版權**：Copyright (c) 2016 Nathan Rugg

---

## 8. PNG alpha 藏字（steganography.js 演算法）

- **用途**：`utils/steganography.ts` 把 `toKc3Replay()` JSON 寫進出擊分享卡 PNG 的
  alpha，讓 KC3Kai battleplayer 的 Upload image 能解出同一份重播。
- **來源演算法**：Peter Eigenschink steganography.js v1.0.1——
  https://github.com/petereigenschink/steganography.js
  與 KC3Kai kancolle-replay 內建的 `reader/steganography.js` 同一套預設
  （t=3、threshold=1、codeUnitSize=16）。本專案只保留 ImageData 編解碼，無 DOM。
- **授權**：MIT License
- **版權**：Copyright (C) 2012, Peter Eigenschink

---

## 9. 裝備藍字加成表 (Equipment bonus table)

- **用途**：`utils/equip-bonus-table.json`（由 `utils/equip-ref.ts` 讀取）——情報總括「配裝參考」列出特定艦×裝備的藍字補正。
- **來源**：KC3Kai kancolle-replay `js/data/mst_slotitem_bonus.json`
  —— https://github.com/KC3Kai/kancolle-replay （對應 wikiwiki.jp/kancolle 裝備ボーナス）
  - 採用版本：[commit `185eb24a2e233654b7856c2441d028a2f25b329a`](https://github.com/KC3Kai/kancolle-replay/blob/185eb24a2e233654b7856c2441d028a2f25b329a/js/data/mst_slotitem_bonus.json)（2026-11-11）。
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2026 dragonjet
- **限制**：社群機讀表，**不是**遊戲封包驗證。UI 必須說明尚未以遊戲實際資料驗證，來源與歸屬只記於專案文件；欄位語意未以真封包核對者不自行命名或推導。

## 9b. 主砲命中適性（fit）表

- **用途**：`utils/equip-ref.ts` 的 `buildFitRules()`——配裝參考的晝戰命中項／過重。
- **來源**：wikiwiki.jp/kancolle「命中と回避」#BBfit，轉寫為以 start2 日文原名解析的裝備 id 與艦級條件。
- **性質**：遊戲機制數值（命中項），屬事實性資訊非著作權標的；Atlanta／大淀已從輕巡標準懲罰排除，避免與個別表疊加。未標 unverified 以外的新口徑不猜。

## 10. 任務導覽目錄

- **用途**：`utils/quest-catalog-data.ts`（由 `utils/quest-flow.ts` 讀取）——任務 `api_no`、週期、前置與開放邊，供情報總括任務導覽使用；`utils/quest-catalog-rewards.json`——任務資源、固定報酬與選擇報酬，供任務導覽和 panel 共用。
- **翻譯資料**：`utils/quest-catalog-translations.en.json`、`utils/quest-catalog-translations.zh-TW.json` 的英譯及早期繁中對照參考 KC3Kai kc3-translations 的 `data/en/quests.json` 與 `data/tcn/quests.json`（commit `74b37f83b52df52bb4d76f62e4463603fcc7ec3a`；2026 年南瓜任務與 B218 參考 commit `6fed2aac44a1ca95f2892bb1af93a6bc0e60b667`）。`zh-TW` 文案由本專案以台灣華語重新校訂；上游資料只作對照，不作為台灣用語或任務條件的定稿依據。上游缺少的任務由本專案補譯。
  - 專案：https://github.com/KC3Kai/kc3-translations
  - 授權與版權：MIT License，Copyright (c) 2015-2021 KC3改。
- **來源**：
  - 任務獎勵 `utils/quest-catalog-rewards.json`：依 wikiwiki 任務總表及各任務分類表的獎勵欄整理；新任務與已封存的期間限定任務另查「新着任務」及「過去の期間限定任務」。資源數值沿用各欄位，其他獎勵保留固定／選擇分組；來源代號留在資料列供追查。
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E5%87%BA%E6%92%83%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E7%B7%A8%E6%88%90%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%BC%94%E7%BF%92%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E9%81%A0%E5%BE%81%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E5%B7%A5%E5%BB%A0%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%96%B0%E7%9D%80%E4%BB%BB%E5%8B%99
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E9%81%8E%E5%8E%BB%E3%81%AE%E6%9C%9F%E9%96%93%E9%99%90%E5%AE%9A%E4%BB%BB%E5%8B%99
  - `utils/quest-catalog-reward-names.json` 的既有艦名、裝備名與消耗品譯名取自本專案 `samples/i18n/ship-names-i18n-player.csv`、`samples/i18n/equipment-names-i18n.csv` 及 `utils/item-catalog.ts`；未收錄的獎勵名稱由本專案依日文名稱撰寫台灣華語與英文對照。
  - 開放邊 `KC3_UNLOCKS_RAW`：KC3Kai 任務解鎖關係，只保留「前置 → 後續」的數字邊。
    https://github.com/KC3Kai/KC3Kai
  - 名稱、內文、wiki 代號、週期與前置清單：自社群任務目錄整理的事實欄位；來源網址不寫進資料檔。
  - 開放条件 `WIKI_QUEST_GRAPH_RAW` 與實裝期間 `LIMITED_QUEST_WINDOWS_RAW`（`utils/quest-graph-data.ts`）：由 `tools/quest-graph/generate.py` 解析 wikiwiki 任務總表「開放条件/備考」與「実装」欄產生（實裝期間只取期間限定任務的開始／結束日期），只保留前置 `api_no`、AND／OR 組合與【検証中】等驗證旗標，不收錄頁面文字。只在開發者更新任務資料時手動執行；日期資料另讀兩個歷史頁，請求間隔至少兩秒；擴充執行時不連網。
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99
  - 任務首次可核實實裝日 `QUEST_RELEASE_DATE_RAW`（`utils/quest-release-date-data.ts`）：同一產生器解析 wikiwiki 現行任務總表與歷史任務頁「実装」欄，取同一任務最早明載日期；已封存或缺少日期的任務，以 wikiwiki 歷史頁與ぜかまし任務攻略可核實的公告日期補值，只收錄 `[api_no, 日期]`，沒有依據時留 `null`。不收錄頁面文字。
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/4
    https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%9C%9F%E9%96%93%E9%99%90%E5%AE%9A2
    https://zekamashi.net/kancolle-kouryaku/2026sinsyun-geishun/
    https://zekamashi.net/kancolle-kouryaku/harunokikan/
    https://zekamashi.net/kancolle-kouryaku/daiichiyugeki-zyunbi/
    https://zekamashi.net/kancolle-kouryaku/2026haru-syoubu1/
    https://zekamashi.net/kancolle-kouryaku/2026tuyu-utyuuensyuu/
    https://zekamashi.net/kancolle-kouryaku/2026tuyu-boueisen/
    https://zekamashi.net/kancolle-kouryaku/2026tuyu-kaizyougoei/
    https://zekamashi.net/kancolle-kouryaku/kantai13syuunen-kankansikizyunbi/
    https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-ninmu1/
  - 年任換期月 `YEARLY_QUEST_RESET_MONTH_RAW`（同檔）：同一產生器解析 wikiwiki 任務總表年任表的「N月スタート」分組與「開放条件/備考」欄的「イヤーリー(N月)」，兩者一致才收錄月份。遊戲 `api_label_type` 101–112＝100＋換期月的解讀，與季任 3／6／9／12 月換期的劃分，以本專案 `samples/Quest.json` 為準，並對照 ElectronicObserver `ElectronicObserver/Data/QuestData.cs`（LabelType 註解）與 KC3Kai `src/library/objects/Quest.js`、`src/library/managers/QuestManager.js`；`utils/quest-cycle.ts` 為 clean-room 重寫，未複製程式碼。
  - 前提／後續 `ZEKAMASHI_QUEST_GRAPH_RAW`（同檔）：同一產生器解析ぜかまし各任務攻略「前提に…あり。後続に…あり。」敘述，只保留任務 `api_no` 關係與「要確認」「他不明」等註記旗標，不收錄文章內容。頁面快取於 `tools/quest-graph/.cache/`（不進 git），之後只重抓 sitemap lastmod 有變動或新發表的文章，請求間隔至少 2 秒。
    https://zekamashi.net/
  - 前置 `QUEST_PLANNER_GRAPH_RAW`（同檔）：同一產生器讀取 poi-plugin-quest-planner 固定 commit（`8b18557b8c19e4d3caa8ff08b6d129c20da825ba`）的 `data/quests.json`，只保留 `dependencies` 的任務 `api_no` 與期間限定前置代號，取代目錄裡同源（kcQuests）的舊版 poi 前置。
    https://github.com/RikaKagurasaka/poi-plugin-quest-planner
    授權與版權：MIT License，Copyright (c) 2026 Rika。
  - 單發任務樹 `TSUKINOHASHI_QUEST_GRAPH_RAW`（同檔）：同一產生器解析艦これ単発任務マネージャ `main.js` 的任務連線與各任務說明開頭的紅字前置，只保留任務 `api_no` 關係；只在其他來源衝突時作為額外引用與投票，不推翻沒有衝突的結果。
    https://tsukinohashi.com/mission-manager
  - 前置 `KCWIKI_QUEST_GRAPH_RAW`（同檔）：同一產生器解析舰娘百科任務總表的「前置」欄（只抓總表一頁並快取；該站 robots.txt 為 Crawl-delay 100），只保留任務 `api_no` 關係與「待验证」等旗標，不收錄頁面文字。poi／kcQuests 的前置由此站抽出，兩者計票時合為一票。
    https://zh.kcwiki.cn/wiki/%E4%BB%BB%E5%8A%A1
    網站內容授權：知识共享署名-非商业性使用-相同方式共享（CC BY-NC-SA）；本專案只取任務關係事實。
  - 代號與名稱補齊 `QUEST_CATALOG_SUPPLEMENT_RAW`（同檔）：目錄有 `api_no` 卻缺 wiki 代號或名稱的任務（例：1020＝2409B1），由 kc3-translations commit `5f1c5a9c57e7eec1863dd6be4d69694807f768f1` 的 `data/jp/quests.json` 補上；同一份資料也提供新任務的 `api_no` 與日文任務說明原文（含 2026-12-18 Xmas 4 任務、時津風改二任務、2026-12-27 年末年始 5 任務、F145 與 2027-01-01 新春 6 任務）。
- **攻略事實核對**：任務條件以遊戲日文任務原文為基礎，優先查對 wikiwiki 任務表及 Zekamashi 對應攻略；必要時參考 wikiwiki 或 Zekamashi 的海域攻略。英文任務資料只供輔助比對，不得推翻日文任務表或上述攻略。僅整理艦種、艦名、編成位置、數量、海域、節點與勝利條件等事實，文案由本專案自行撰寫。
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E5%87%BA%E6%92%83%E4%BB%BB%E5%8B%99
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E7%B7%A8%E6%88%90%E4%BB%BB%E5%8B%99
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%BC%94%E7%BF%92%E4%BB%BB%E5%8B%99
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E3%82%B1%E3%83%83%E3%82%B3%E3%83%B3%E3%82%AB%E3%83%83%E3%82%B3%E3%82%AB%E3%83%AA%E4%BB%BB%E5%8B%99
  - https://wikiwiki.jp/kancolle/%E9%8E%AE%E5%AE%88%E5%BA%9C%E6%B5%B7%E5%9F%9F/1-6
  - https://wikiwiki.jp/kancolle/%E5%8C%97%E6%96%B9%E6%B5%B7%E5%9F%9F/3-5
  - https://wikiwiki.jp/kancolle/%E5%8D%97%E8%A5%BF%E8%AB%B8%E5%B3%B6%E6%B5%B7%E5%9F%9F/2-2
  - https://wikiwiki.jp/kancolle/%E5%8D%97%E6%96%B9%E6%B5%B7%E5%9F%9F
  - https://zekamashi.net/kancolle-kouryaku/yonsuisen-zyunbi/
  - https://zekamashi.net/kancolle-kouryaku/1-3/
  - https://zekamashi.net/kancolle-kouryaku/3-5/
  - https://zekamashi.net/kancolle-kouryaku/akashi-goei/
  - https://zekamashi.net/kancolle-kouryaku/kaiboukan-mamoru/
  - https://zekamashi.net/kancolle-kouryaku/kuma-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/hamanami-tekityuu/
  - https://zekamashi.net/kancolle-kouryaku/haguro-penang/
  - https://zekamashi.net/kancolle-kouryaku/noshirokaini-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/seiei-sisihunzin/
  - https://zekamashi.net/kancolle-kouryaku/yonkousen-zenryoku/
  - https://zekamashi.net/kancolle-kouryaku/yamakaze-batubyou/
  - https://zekamashi.net/kancolle-kouryaku/inagikaini-batubyou/
  - https://zekamashi.net/kancolle-kouryaku/sanzyuuniku-tukizisentousyoukai/
  - https://zekamashi.net/kancolle-kouryaku/soubi-kaisyuu-syuutyuu/
  - https://zekamashi.net/kancolle-kouryaku/soubi-kaisyuu-2/
  - https://zekamashi.net/kancolle-kouryaku/kaiboukan-sinpatu/
  - https://zekamashi.net/kancolle-kouryaku/2026syoka-kousyouseiri/
  - https://zekamashi.net/kancolle-kouryaku/2-5/
  - https://zekamashi.net/kancolle-kouryaku/1yb3h-tekityuutoppa/
  - https://zekamashi.net/kancolle-kouryaku/daikyuusentai/
  - https://zekamashi.net/kancolle-kouryaku/tamokutekitousaibokan-kitakamikaisan/
  - https://zekamashi.net/kancolle-kouryaku/kisonsoubi-taikuuheisoukaihatu/
  - https://zekamashi.net/kancolle-kouryaku/kaizyouhokyuusen-kakuho/
  - https://zekamashi.net/kancolle-kouryaku/sigurekaisan-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/syoka-seieikidoubutai/
  - https://zekamashi.net/kancolle-kouryaku/hayanami-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/hubukikaisan-batubyou/
  - https://zekamashi.net/kancolle-kouryaku/hiryuukaisan-sippuudotou/
  - https://zekamashi.net/kancolle-kouryaku/akizukikaini-suisan/
  - https://zekamashi.net/kancolle-kouryaku/tamanami-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/senryakuheitan-yusou/
  - https://zekamashi.net/kancolle-kouryaku/2026pumpkin-1/ ～ https://zekamashi.net/kancolle-kouryaku/2026pumpkin-11/
  - https://zekamashi.net/kancolle-kouryaku/amagiri-sagiri-nanpou/
  - https://zekamashi.net/kancolle-kouryaku/senryakuheitan-kakutyou/
  - https://zekamashi.net/kancolle-kouryaku/nansei-kiti/
  - https://zekamashi.net/kancolle-kouryaku/hisendan-yawatamaru/
  - https://zekamashi.net/kancolle-kouryaku/1-6/
  - https://zekamashi.net/kancolle-kouryaku/kiyosimokaini-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/hayasimokaini-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/ukurugata-bouei/
  - https://zekamashi.net/kancolle-kouryaku/nitouyusoukan-unnyou/
  - https://zekamashi.net/kancolle-kouryaku/yusousendangoeibutai-syutugeki/
  - https://zekamashi.net/kancolle-kouryaku/2026syoka-suizyoudageki/
  - https://zekamashi.net/kancolle-kouryaku/bay-batubyou/
  - https://zekamashi.net/kancolle-kouryaku/yuudati-harusame/
  - https://zekamashi.net/kancolle-kouryaku/daikyuusentai-zensen/
  - https://zekamashi.net/kancolle-kouryaku/tamokutekitousaibokan-kitakamikaisan/
  - https://zekamashi.net/kancolle-kouryaku/sanma-junbi-ensyuu-2026/
  - https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-ninmu1/
  - https://zekamashi.net/kancolle-kouryaku/2026sannma-ensyuu/
  - https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-ninmu2/
  - https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-ninmu3/
  - https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-ryouri/
  - https://zekamashi.net/kancolle-kouryaku/sanmaryou2026-kakutyou/
  - https://zekamashi.net/kancolle-kouryaku/2026sannma-kihon/
  - https://zekamashi.net/kancolle-kouryaku/sannma2025-drop-hensei/
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%9C%9F%E9%96%93%E9%99%90%E5%AE%9A2
  - https://wikiwiki.jp/kancolle/%E9%8E%AE%E5%AE%88%E5%BA%9C%E6%B5%B7%E5%9F%9F/1-1
  - https://wikiwiki.jp/kancolle/%E4%B8%AD%E9%83%A8%E6%B5%B7%E5%9F%9F/6-4
  - https://wikiwiki.jp/kancolle/%E6%97%A9%E9%9C%9C%E6%94%B9%E4%BA%8C
  - https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99/%E6%96%B0%E7%9D%80%E4%BB%BB%E5%8B%99
- **海域標籤與編號對照**：依各海域介紹核對海域名稱、地圖編號與世界範圍；多階段地圖另保留攻略慣用的關卡編號。
  - https://zekamashi.net/kancolle-kouryaku/tinzyuhu-kaiiki/
  - https://zekamashi.net/kancolle-kouryaku/nanseisyotou-kaiiki/
  - https://zekamashi.net/kancolle-kouryaku/hoppou-kaiiki/
  - https://zekamashi.net/kancolle-kouryaku/seihou-kaiiki/
  - https://zekamashi.net/category/kancolle-kouryaku/nanpou-kaiiki/
  - https://zekamashi.net/kancolle-kouryaku/tyuubu-kaiiki/
  - https://zekamashi.net/kancolle-kouryaku/nansei-kaiiki/
- **授權**：任務譯文沿用 KC3Kai kc3-translations 的 MIT License；開放邊沿用 KC3Kai 的 MIT License（見下方全文）。
- **版權**：KC3Kai 部分 Copyright (c) 2015-2026 dragonjet。任務名稱與內文屬遊戲原文（DMM／Kadokawa），本專案不主張其著作權。
- **限制**：不是封包驗證。週期只用來判斷本機領獎是否仍屬本期；年任開始月未進目錄，不對齊年度。

## 11. 任務進度條件表 (Quest goal data)

- **用途**：`utils/quest-goal-data.ts`（由 `tools/quest-goal/generate.py` 產生）的逐任務進度條件：
  計數事件、海域、節點 edge、旗艦／僚艦／艦種／艦級等篩選與所需次數。只收錄結構化條件，
  不收錄原說明文字。
- **來源**：poi — https://github.com/poooi/poi 的 `assets/data/fcd/questgoal.json`，
  固定 commit `4019a026dab02f1ddbaf325937164fb30181e506`（資料版本 2026/12/20/01）。
- **判定邏輯**：`utils/quest-goals.ts` 依該專案 `skills/quest-goal-data/SKILL.md` 記載的欄位語意
  （艦娘 id 表示該改造階段以後、僚艦條目的 OR／AND 與是否含旗艦、mapcell 為 edge 編號等）
  由本專案自行實作，未複製其程式碼。工廠類事件的計數單位（開發按取得件數、解體按艘、廢棄裝備
  `times` 按次而類別／裝備篩選按件、近代化改修只算 `api_powerup_flag` 為 1、裝備改修不論成敗）
  依 poi `views/redux/middlewares/quests-cross-slice.ts` 與 KC3Kai `src/library/modules/Kcsapi.js`
  （https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet）交叉比對。
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2021 poi contributors
- **離線交叉稽核來源（不直接匯入）**：ElectronicObserverEN/Data — https://github.com/ElectronicObserverEN/Data 的
  `Data/QuestTrackersV2.json` 與 `Data/QuestsMetadata.json`，固定 commit `d3c6a7d998198b0bc52e0196ff5067dd35c03137`
  （由 `tools/quest-goal/audit-eo.ts` 離線讀取並快取於 `.cache/`）。僅用於產出差異報告供人工依日文原文與實測裁決，
  未將其資料或追蹤器程式碼納入擴充產物。

---

## 11b. 任務達成條件表（編成、裝備準備／機種轉換、海域攻略）

- **用途**：`tools/quest-prep/conditions.py`（人工審核資料）→ `utils/quest-prep-data.ts`（產生物），由
  `utils/quest-prep.ts` 自行實作判定，對照目前鎮守府顯示「可完成」。只收錄結構化條件，不收錄說明文字。
- **現行依據（2026-11-03 逐筆核對）**：
  - wikiwiki.jp/kancolle「任務/編成任務」「任務/工廠任務」各任務列的說明與備註（遊戲機制說明，條件依據）。
  - KC3Kai kc3-translations `data/jp/quests.json`（commit `e72c4261e7e6a39bcf4918d461b2ea15ff9f4bf3`）的任務說明原文與備註
    （例：174／175「第一艦隊でなくても可」、149 於 2025-01-28 改為五艘中任四艘）。
    https://github.com/KC3Kai/kc3-translations ，MIT License，Copyright (c) 2015-2026 dragonjet
- **比對草稿（不直接採用）**：kcwiki-quest-data（commit `4bb60dd3b1069191867cd8455a898ed898eb4c36`，2024-06 後未更新），
  `generate.py --report` 只用來列出與現行條件的差異。https://github.com/kcwikizh/kcwiki-quest-data
- **判定語意**：ElectronicObserver `ElectronicObserver/Other/Information/kcmemo.md`「クライアント側で達成判定がなされる任務」
  （條件齊備時 `api_state` 仍為 2、`api_progress_flag` 只反映廢棄進度）；KC3Kai `src/library/managers/QuestManager.js`
  的 `isPrerequisiteFulfilled()`（626／643／645／654／663／1123／1138 的持有判定）交叉比對。未複製程式碼。
  https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
- **id**：艦娘、裝備以 `samples/start2-master.json` 換成 master id，道具 id 取自 `utils/item-catalog.ts`。
  該樣本 2026-11-03 以使用者總括頁備份裡擴充自行擷取的 start2（2026-11-03 15:13）更新，補上 748／749／902／1071 四艘與
  裝備 589；更新前先以公開 start2 鏡像 https://github.com/Tibowl/api_start2 （commit `23637be57ac23a7b4281f193b836fa568ead8ee4`，
  2026-10-14）找出缺漏並交叉比對，艦娘部分兩者一致。
- **裝備鎖定**：`api_req_kaisou/lock` 的請求 `api_slotitem_id` 與回應 `api_locked` 依 KC3Kai `src/library/modules/Kcsapi.js`
  與 poi `views/redux/info/equips.ts` 交叉比對；「準備用的裝備須未鎖定」依 KC3Kai `src/library/managers/GearManager.js`
  `countFree()` 與 kc3-translations 任務備註。

---

## 9c. 改造消耗例外表與艦娘經驗表

- **用途**：`utils/remodel-cost-data.ts`（由 `tools/remodel-cost/generate.py` 產生，`utils/remodel-goals.ts`
  讀取）——情報總括「目標規劃」的推算類改造消耗（開發資材、高速建造材、新型砲熕兵裝資材、改修資材、
  工廠資源與額外消耗裝備／最低星等），以及等級對累計經驗的對照（Lv1–99）。
- **來源**：KC3Kai `src/library/modules/RemodelDb.js`（`calcDevMat`、`calcTorch`、`calcGunMat`、
  `calcScrew`、`calcArsenalMat`、`isIgnoreDevMat`，以及 `calcSkilledLookoutsMax`、`calcType21RadarStar4`、
  `calcType22RadarStar4`、`calcSubRadars`、`calcType0SeaplaneStar4`、`calcType13RadarStar8`、
  `calcTriple25mmStar2`、`calcGun127CK2Star4` 內的逐艦數量；嵐改 `354` 的 `12.7cm連装砲C型改二★+4`
  依 wikiwiki／ぜかまし實測覆寫為 2）與 `src/data/exp_ship.json`，
  commit `55605eb22e1c5aa0bd3291f382f44216ce5ce219`。https://github.com/KC3Kai/KC3Kai
- **授權**：MIT License
- **版權**：Copyright (c) 2015-2026 dragonjet
- **取用方式**：只擷取數值事實（改造前 master id → 數量、等級 → 累計經驗），不複製程式碼；開發資材
  的判定通則在 `utils/remodel-goals.ts` 依 clean-room 重寫。經驗表以 wikiwiki.jp/kancolle「経験値」頁
  抽驗（Lv50、88、98、99）。
- **限制**：這些數量不在遊戲 master 裡，**不是**封包驗證；介面一律標「推算」。表內沒有的新艦不代表
  確定不需要。等級、彈藥、鋼材與設計圖等七種道具取自遊戲 master（`api_mst_ship`、
  `api_mst_shipupgrade`），不屬於本條；其欄位語意以 `samples/start2-master.json` 對照
  wikiwiki.jp/kancolle「改造」頁核對。

## 先制對潛條件

- **來源**：wikiwiki.jp/kancolle「対潜攻撃」的「対潜先制爆雷攻撃／発動条件」表與補充說明，核對日期 2026-10-01。
  https://wikiwiki.jp/kancolle/対潜攻撃#oasw
- **用途**：`utils/opening-asw.ts` 自行實作艦型、改造階段、顯示對潛值與原始裝備對潛值的條件判定；未複製第三方程式碼或頁面文字。艦與裝備 ID 以本專案真實 start2 樣本核對。遊戲不提供資格旗標，因此介面標為推算。

---

## 士氣回復與入渠高速修復

- **遊戲機制**：wikiwiki.jp/kancolle「疲労度」「野埼」兩頁（自然回復每 3 分鐘 +3、上限 49；野埼給糧
  +2／+3、上限 54、先自然回復再給糧），核對日期 2026-10-04。給糧計時器全帳號共用、重置與不重置的條件、
  滿 15 分進港結算並捨去零頭，依 wikiwiki「野埼」與 NGA 玩家社群的野埼研究（2025-12）交叉比對，核對日期 2026-11-17。
  未改野埼只給糧 cond ≥49 的艦、士氣條件落空時計時器不重置且之後只結算 1 次，依同一份 NGA 研究的社群驗證結果。入渠完成時 cond 補到 40、40 以上維持原值，
  由使用者確認，並與 ElectronicObserver `Data/ShipData.cs` 的入渠完成處理一致。高速修復時把母港觀測的 cond 補到 40、
  自然回復仍從母港時刻起算，由使用者確認，與 ElectronicObserver `Data/ShipData.cs`（`Repair()`）及
  `Data/FleetManager.cs`（`CalculateConditionHealingEstimation`）一致。
- **回復相位推估**：以前後兩次母港的 cond 增量推估 3 分鐘週期的相位，做法參考 ElectronicObserver
  `Data/FleetManager.cs` 的 `UpdateConditionPrediction` — https://github.com/andanteyk/ElectronicObserver ，
  MIT License，Copyright (c) 2014 Andante。只採用推估思路，區間表示、排除條件與取最壞情況的上下界為本專案自行設計。
- **封包欄位**：`api_req_nyukyo/speedchange` 請求的 `api_ndock_id`（1 起算的入渠槽編號、回應不帶資料），
  本專案無樣本，依下列兩個專案的解析交叉比對：
  - KC3Kai `src/library/modules/Kcsapi.js` — https://github.com/KC3Kai/KC3Kai ，MIT License，
    Copyright (c) 2015-2026 dragonjet
  - ElectronicObserver `Observer/kcsapi/api_req_nyukyo/speedchange.cs`、`Data/DockData.cs` —
    https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
- **用途**：`utils/cond.ts`、`utils/state.ts`、`entrypoints/background.ts` 自行實作；只採用欄位名稱與語意，
  未複製第三方程式碼。

---

## 泊地修理計時器

- **遊戲機制**：wikiwiki.jp/kancolle「明石」泊地修理節（計時器全艦隊共用、重置條件、出擊中繼續計時、遠征重置、
  回復以分鐘判定），５－４水上編成研究室〈明石 泊地修理バグ 応用編〉（2016-03-30，多明石共用計時與解體／改修不重置的實測），
  TakaFlight〈「プリセット明石」の動きをログから検証してみた〉（note，2026-09 的實測日誌：20 分後以別編成進港也從該時刻重新起算），
  核對日期 2026-11-20。
- **交叉比對的實作**（只採用規則語意，未複製程式碼）：
  - KancolleSniffer `KancolleSniffer/Model/AkashiTimer.cs` — https://github.com/fujieda/KancolleSniffer ，
    Apache License 2.0，Copyright (C) 2014, 2015 Kazuhiro Fujieda（全帳號單一起算時刻、工作艦旗艦艦隊編成變更重置、
    進港滿 20 分重置、回復偵測重置、`RepairTime` 以分鐘向上取整）
  - ElectronicObserver `ElectronicObserver/Data/FleetManager.cs`、`ElectronicObserver/Data/FleetData.cs` —
    https://github.com/ElectronicObserverEN/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
    （`AnchorageRepairingTimer` 全帳號單一、編成變更後旗艦為工作艦才重置、隨伴艦一括解除不重置、回復偵測重置）
- **用途**：`utils/state.ts`（`repairAnchor`）與 `utils/repair.ts`（`predictRepairHp`、`repairProgress`）自行實作。

---

## 月常遠征（`api_reset_type`）

- **封包欄位**：`api_start2/getData` 的 `api_mst_mission[].api_reset_type`，值為 1 的遠征每月只能通關一次。
  `samples/start2-master.json` 中值為 1 的有 16 條（42、43、44、46、A4–A6、B2–B6、D2、D3、E1、E2）；
  語意依下列兩個專案的解析交叉比對：
  - KC3Kai `src/pages/devtools/themes/natsuiro/natsuiro.js` — https://github.com/KC3Kai/KC3Kai ，MIT License，
    Copyright (c) 2015-2026 dragonjet（遠征規劃以 `api_reset_type == 1` 標示月常並接每月重置時間）
  - ElectronicObserver `ElectronicObserver/Data/MissionData.cs` — https://github.com/andanteyk/ElectronicObserver ，
    MIT License，Copyright (c) 2014 Andante（`ResetType => api_reset_type`，註解為進捗リセットタイミング）
- **用途**：`utils/state.ts` 把值存進 `masterMissions`，`utils/expedition-plan.ts` 據此把月常遠征排除在排序外；
  只採用欄位名稱與語意，未複製第三方程式碼。

---

## 遠征清單（`api_get_member/mission`）

- **封包欄位**：`api_list_items[]`（`api_mission_id`、`api_state`）與 `api_limit_time`，佈局以本專案樣本
  `samples/mission-list.json` 為準；下列資料只作交叉比對：
  - KC3Kai `src/library/modules/Kcsapi.js`（`api_limit_time[0]` 當月常重置時間）與
    `src/library/helpers/KanColleHelpers.js` 的 `monthlyUnlockTable`（月常的前置遠征；樣本中不在清單的月常正好是
    本期前置未成功者）— https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet
  - ElectronicObserver `ElectronicObserver/Other/Information/apilist.txt`（`api_state` 0＝未出撃、1＝未達成、2＝達成済み）
    — https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
- **用途**：`utils/state.ts` 記下最近一次的清單，`utils/expedition-plan.ts` 只建議清單裡的遠征、以 `api_limit_time`
  當月常本期截止。`utils/expedition-unlock.ts` 的月常每期前置（九條）取自 wikiwiki.jp/kancolle「遠征」的開放要件表，
  再與 `monthlyUnlockTable` 逐條比對一致；只採用欄位名稱、語意與這九條遊戲事實，未複製第三方程式碼。

---

## 解體與近代化改修的裝備去留

- **封包欄位**：解體走 `api_req_kousyou/destroyship`、廢棄裝備走 `api_req_kousyou/destroyitem2`；解體與
  `api_req_kaisou/powerup` 的請求欄位 `api_slot_dest_flag` 為 1 時，被解體艦／餌艦的裝備隨艦廢棄，
  為 0 時卸下保留。本專案無樣本，依下列三個專案的解析交叉比對：
  - KC3Kai `src/library/modules/Kcsapi.js`、`src/library/managers/ShipManager.js` —
    https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet
  - poi `views/redux/middlewares/equips-cross-slice.ts` — https://github.com/poooi/poi ，
    MIT License，Copyright (c) 2015-2021 poi contributors
  - ElectronicObserver `Observer/kcsapi/api_req_kaisou/powerup.cs`、`Other/Information/apilist.txt` —
    https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
- **用途**：`utils/state.ts` 的 `removeShips()` 自行實作；只採用端點、欄位名稱與語意，未複製第三方程式碼。
  補強增設的裝備一併移除，與 KC3Kai 一致（poi、ElectronicObserver 只處理一般槽）。

---

## 近代化改修餘量（耐久／對潛上限與結婚耐久）

- **規則**：耐久改修上限 +2、對潛改修上限 +9（僅限結婚前對潛上限大於 0 的艦）、結婚後基礎耐久依初期耐久
  增加 4–9 並受 `api_taik[1]` 限制。運的改修總量取 master `api_luck` 的差。依下列兩個專案交叉比對，
  並以 `samples/slot_to_port.json` 427 艘的 `api_maxhp`／`api_lucky` 驗算：
  - ElectronicObserver `ElectronicObserver/Data/ShipDataMaster.cs`、`ElectronicObserver/Data/ShipData.cs` —
    https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante
  - KC3Kai `src/library/objects/Ship.js` — https://github.com/KC3Kai/KC3Kai ，MIT License，
    Copyright (c) 2015-2026 dragonjet
- **用途**：`utils/state.ts` 的 `modernHpCap()` 與 `modernCap`、`utils/ship-roster.ts` 的 `modernRemain` 自行實作；
  只採用規則常數與公式，未複製第三方程式碼。

---

## 出擊帳單估算（補給、修理、支援艦隊）

- **遊戲機制**：wikiwiki.jp/kancolle「補給」（艦載機每架 5 鋁土、結婚艦補給 85 折）與「支援艦隊」
  （支援遠征只對派出後同海域的第一趟出擊有效、本隊回港時歸還；燃料 50%，彈藥依正規空母／輕空母／
  水上機母艦是否滿 3 艘取 40% 或 80%，小數進位），核對日期 2026-11-12，讀原始 HTML 核對。
- **封包欄位與演算法參照**（clean-room，只採用欄位名稱、語意與規則，未複製程式碼）：
  - KC3Kai `src/library/objects/Ship.js`（`api_ndock_item` 讀法、`calcResupplyCost` 的結婚折扣）、
    `src/library/modules/Kcsapi.js`（`api_req_hokyu/charge`、`api_req_nyukyo/start`）、
    `src/library/objects/Fleet.js`（`calcSupportExpeditionCost` 的燃彈比例）、
    `src/library/managers/SortieManager.js`（`getSupportingFleet` 以 `api_disp_no`＋海域辨認支援艦隊）——
    https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet
- **本專案樣本**：`samples/slot_to_port.json`（`api_ndock_item`）、`samples/air-corps-supply.json`
  （`api_after_fuel`／`api_after_bauxite`）、`samples/61-5-jibun-rengou-node52.json`（支援航空戰的
  `api_deck_id` 與 `api_f_lostcount`）。
- **用途**：`utils/sortie-bill.ts`、`utils/event-projector.ts` 自行實作。

---

## 回應結果碼（`api_result`）的判定

- **用途**：`utils/kcsapi.ts` 的 `parseKcsapiResponse` 在外層 `api_result` 不是 1 時拒絕整筆回應。
- **性質**：欄位位置與「不是 1 即不處理」屬遊戲 API 的事實性語意；本專案自行以 TypeScript 撰寫，
  未複製任何原始碼。
- **參照來源**：
  - ElectronicObserver `ElectronicObserver/Observer/APIObserver.cs`（`LoadResponse`）——
    https://github.com/andanteyk/ElectronicObserver （MIT License）
  - KC3Kai `src/library/objects/Request.js`（`validateData`）—— https://github.com/KC3Kai/KC3Kai
    （MIT License）
- **限制**：本專案沒有錯誤回應的真實封包；各錯誤碼的意義不加以區分。

---

## 演習對手清單的欄位語意

- **用途**：`utils/state.ts` 解析 `api_get_member/practice` 的 `api_state`（0＝本輪未交戰、1–6＝E–S）與
  `api_create_kind`（0＝演習艦隊【第一群】、1＝【第二群】、2＝舊式【全體】），面板演習畫面
  `entrypoints/panel/practice.ts` 據以顯示，閒置檢查（`utils/idle-check.ts`）據以計算本輪剩餘場數。
- **性質**：遊戲 API 欄位的事實性語意；本專案自行以 TypeScript 撰寫，未複製任何原始碼或譯文。
- **參照來源**：
  - KC3Kai `src/pages/devtools/themes/natsuiro/natsuiro.js`（`PvPList`）—— https://github.com/KC3Kai/KC3Kai
    （MIT License）
  - KC3Kai kc3-translations `data/jp/terms.json`（`PvpListCreateType0–2`）——
    https://github.com/KC3Kai/kc3-translations （MIT License）
- **本專案樣本**：`samples/practice-list-after-battles.json`（`api_state` 與兩筆結算交叉比對；`api_create_kind` 為 0）。

---

## 出擊結算的道具掉落（`api_get_useitem`）

- **用途**：`utils/state.ts` 的 `battleResultUseItemDrops` 解析出擊結算的道具掉落（例如秋刀魚），
  寫進 `battleInfo.useItemDrops`，再由 `utils/event-projector.ts` 存入出擊紀錄的 `useItemDrops`。
- **性質**：遊戲 API 欄位的事實性語意；本專案自行以 TypeScript 撰寫，未複製任何原始碼。
- **參照來源**：KC3Kai `src/library/objects/Node.js`（戰鬥結算處理：`api_get_useitem` 存在時取
  `api_useitem_id`，缺席視為沒有道具掉落）—— https://github.com/KC3Kai/KC3Kai （MIT License），
  2026-11-19 核對 master；ElectronicObserver `ElectronicObserver/Data/Battle/BattleResultData.cs`
  （`DroppedItemID`：`api_get_flag[0]` 非 0 時讀 `api_get_useitem.api_useitem_id`）——
  https://github.com/ElectronicObserverEN/ElectronicObserver （MIT License），2026-12-19 核對 master。
- **樣本**：沒有道具的情形以 `samples/6-5-battleresult-clear.json`、`6-5-battleresult-before-clear.json`、
  `5-6-1-battleresult-landing.json` 核對（`api_get_flag[0]` 為 0、無 `api_get_useitem`）；有道具的情形以上述兩個
  專案交叉確認，日後若有真實樣本與之不一致，以樣本為準。
  EO 通關附帶的 `api_get_exmap_useitem_id`（見 `samples/6-5-battleresult-clear.json`，值為 `"57"`）另於 `utils/state.ts` 依 poi `views/redux/info/useitems.ts`（https://github.com/poooi/poi ，MIT License）以非 0 累加道具庫存，不收進一般道具掉落統計。

---

## 戰鬥當下量表進度與 EO 擊破欄位（`api_get_exmap_rate`、`api_get_eo_rate`、`api_first_clear`、`api_landing_hp`、終點 `api_eventmap`）

- **用途**：`utils/gauge-clear.ts`、`utils/state.ts` 與 `utils/event-projector.ts` 於戰鬥結算與終點節點當下解析量表原始欄位、判定段落／EO 斬殺並推算戰後量表殘量。
- **性質**：遊戲 API 欄位語意與公開判定規則，依 clean-room 獨立以 TypeScript 撰寫，未複製第三方程式碼。
- **參照來源**：
  - **KancolleSniffer** `KancolleSniffer/Model/ExMapInfo.cs`（`InspectBattleResult()`：以非 0 的 `api_get_exmap_rate` 判定 EO 擊破並取其戰果值；`InspectMapNext()`：於 `api_req_map/next` 以非 0 的 `api_get_eo_rate` 判定 1-6 等無 Boss 戰 EO 的整圖擊破並取其戰果值，字串與數字皆處理）—— https://github.com/fujieda/KancolleSniffer ，Apache License 2.0，Copyright (C) 2014, 2015 Kazuhiro Fujieda。`api_get_exmap_rate` 已與本專案真封包 `samples/6-5-battleresult-{before-clear,clear}.json`（`0` vs `"250"`）核對一致。
  - **KC3Kai** `src/library/objects/Node.js`（戰鬥結算讀取 `api_first_clear`、`api_landing_hp` 的 `api_now_hp`／`api_max_hp`／`api_sub_value`、擊破數式最後一擊判定，`api_req_map/next` 於 `api_next == 0` 帶 `api_eventmap` 時同步伺服器量表，以及 `defineAsBounty` 以 `api_itemget_eo_comment` 識別 1-6 終點並遞增擊破數，供交叉比對 1-6 終點行為）—— https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet。gauge-tp 結算以 `api_now_hp` 為戰前剩餘量、`api_sub_value` 為本場登陸量，戰後值＝`api_now_hp − min(api_now_hp, api_sub_value)`；運輸點終點的 `api_eventmap.api_now_maphp` 為登陸後的值。
  - **ElectronicObserver** `ElectronicObserver/Data/CompassData.cs`（於 `api_req_map/next` 讀取 `api_itemget_eo_comment` 作為 1-6 終點獲得物，供交叉比對）—— https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante。
  - **kcsapi.ts** `api_req_sortie/battleresult/response.ts`、`api_req_combined_battle/battleresult/response.ts`（`api_landing_hp` 三個子欄位的名稱與型別：通常艦隊皆為 number | string，聯合艦隊 `api_now_hp`／`api_max_hp` 僅見字串；型別由真實擷取樣本經 quicktype 產生）—— https://github.com/KagamiChan/kcsapi.ts （npm `kcsapi` 1.260817.0），MIT License，Copyright (c) 2018- Poi contributors。只參照欄位形狀，未複製型別定義。
- **限制**：`api_req_map/next` 帶 `api_eventmap` 在 Boss 戰終點已有本專案樣本 `samples/base-air-raid-3.json`（`api_event_id=5`、`api_next=0`、840/4840）；`api_landing_hp` 在通常艦隊已有本專案樣本 `samples/5-6-1-battleresult-landing.json`（與登陸後的 `samples/5-6-mapinfo-after-landing.json` 一致，證實 `api_now_hp` 為戰前值）；聯合艦隊的字串形式、運輸點終點的 `api_eventmap` 與 1-6 終點的 `api_get_eo_rate` 尚無本專案樣本（kcsapi.ts 的樣本已匿名化，看不到數值），取得後補進 `samples/` 交叉核對，不一致時以樣本為準。

---

## 特殊補強道具（`api_sp_effect_items`）與制空権シミュレータ匯入格式

- **封包欄位**：`api_ship.api_sp_effect_items[].api_kind`（1＝海色リボン、2＝白たすき）；本專案無含該欄位的
  真實封包樣本，依下列兩個專案交叉比對：
  - KC3Kai `src/library/objects/Ship.js` — https://github.com/KC3Kai/KC3Kai （MIT License）
  - 制空権シミュレータ（noro6/kc-web）`src/classes/convert.ts` — https://github.com/noro6/kc-web （MIT License）
- **匯入格式對照**：`utils/deckbuilder.ts` 的 `buildReplayAirCalcDeck()` 與 `AIR_CALC_PLANE_CATS` 對照
  noro6/kc-web v2.54.0 的 `src/classes/convert.ts`、`src/classes/constants/items.ts`、`src/classes/calcManager.ts`
  與 `src/classes/fleet/fleetInfo.ts` 核對欄位語意（`f1`–`f4`、`f1.t`、`ac`、`exa`、`asw`、`spi`、`s`、`sp`）。
  只採用公開交換欄位與類別對照，獨立撰寫，未複製第三方程式碼。

## 單格裝備限制資料（`utils/slot-restrictions.ts`）

- **用途**：`utils/slot-restrictions.ts` 提供面板編成列與聯合艦隊精簡裝備格 hover 顯示的單格裝備限制說明（不可裝備／僅限類別）。
- **來源**：制空権シミュレータ（noro6/kc-web）`src/classes/constants/ships.ts` `SHIP_SLOT_EQUIP_RESTRICTIONS` — https://github.com/noro6/kc-web （MIT License）。2026-12-19 取得的版本已收錄 2026-12-18 實裝的 `754`～`757`；各條另與 wikiwiki 各艦頁的槽位說明核對。
- **取用方式**：clean-room 改寫為本專案的 `SlotEquipTag`／`SlotRestrictionRule` 規則表，未複製第三方程式碼。

## 格納庫增設容量欄位（`api_onslot_max`、`api_req_kaisou/hangar_expand`）

- **用途**：`utils/state.ts` 讀取艦娘實例的 `api_onslot_max` 與監聽 `api_req_kaisou/hangar_expand` 回應的 `api_onslot_max`，修正已增設艦娘的滿載機數、空槽容量與戰損判定，並於面板 hover 顯示增設量 `(+N)`（不手動扣減 `useitem 105` 或高速建造材）。
- **參照來源**（clean-room 改寫，未複製第三方程式碼）：
  - **KC3Kai** `src/library/modules/Kcsapi.js`（`api_req_kaisou/hangar_expand`）與 `src/library/objects/Ship.js`（`slotCapacity()`）— https://github.com/KC3Kai/KC3Kai （MIT License，Copyright (c) 2015-2026 dragonjet）。
  - **制空権シミュレータ（noro6/kc-web）** `src/classes/convert.ts`（`api_onslot_max` 型別定義）— https://github.com/noro6/kc-web （MIT License）。

---

## 能動分歧候選與敵編成預告（`api_select_route.api_select_cells`、`api_e_deck_info`）

- **用途**：`utils/state.ts` 的 `sortieNodeOf()` 於 `api_req_map/start`／`next` 讀取能動分歧的候選節點與遊戲公開的本次敵艦，面板「節點曾遇敵編成」據以列出候選點與「本次敵艦」。
- **性質**：遊戲 API 欄位語意，依 clean-room 獨立以 TypeScript 撰寫，未複製第三方程式碼。
- **參照來源**：
  - **KC3Kai** `src/library/objects.js` 的 `KC3Node`（`defineAsSelector` 讀 `api_select_route.api_select_cells`；建構時把 `api_e_deck_info` 存為 `enemyPreview`）—— https://github.com/KC3Kai/KC3Kai ，MIT License，Copyright (c) 2015-2026 dragonjet。
  - **ElectronicObserver** `ElectronicObserver/Data/CompassData.cs`（`RouteChoices` 讀整個 `api_select_cells` 陣列；`EnemyFleetPreview` 讀 `api_e_deck_info`）—— https://github.com/andanteyk/ElectronicObserver ，MIT License，Copyright (c) 2014 Andante。
- **樣本佐證**：`api_e_deck_info` 已有本專案樣本 `samples/base-air-raid-2.json`、`samples/base-air-raid-3.json`（兩筆 `{ api_kind, api_ship_ids }`）；`api_kind` 兩個專案都沒有解讀，保留原始值、不據以命名。`api_select_cells` 尚無本專案樣本，只依上列兩個專案的解析處理，以陣列長度為準、不假設恰好兩個；取得樣本後補進 `samples/` 交叉核對。

---

## 12. 改修日程與成本資料 (Akashi workshop schedule and costs)

- **用途**：`utils/akashi-schedule-data.ts`（由 `tools/akashi-schedule/generate.py` 產生）的「裝備 × 曜日 × 第一艦隊
  二番艦」可改修對照，由 `utils/akashi-schedule.ts` 查詢。
  改修試算的離線配方分析另取來源 2 的逐星消耗、更新條件與產出星級。來源 1 僅用於日程。
- **來源 1**：KC3Kai `src/data/akashi.json` — https://github.com/KC3Kai/KC3Kai ，固定 commit
  `a8a828a907169c833dfe828f38bb2c262aa499a1`（上游自 2025-06-04 起未更新）。MIT License，
  Copyright (c) 2015-2026 dragonjet。用於交叉比對與補 wiki 缺的條目；該檔以「明石」「明石改」出現在清單內表示
  當天明石單獨即可，已與來源 2 逐日核對一致後換成單獨標記。
- **來源 2（主要）**：wikiwiki.jp/kancolle「改修表」（日文「艦隊これくしょん -艦これ- 攻略 Wiki*」）——
  https://wikiwiki.jp/kancolle/%E6%94%B9%E4%BF%AE%E8%A1%A8 ，取得日 2026-12-19（由開發者瀏覽器儲存快照），頁面
  Last-modified 2026-12-19 08:08:16。取用裝備、曜日、二番艦與改造形態適用條件、改修上限、
  各星級的燃料／彈藥／鋼材／鋁土、一般及確實化的開發與改修資材、消耗裝備與道具數量、更新分支及
  產出星級等遊戲事實。不複製表格文字、版面或說明。艦名、裝備名依
  `samples/start2-master.json` 換成 master id。
- **性質**：clean-room，只取遊戲機制事實；未複製任何程式碼。
- **授權**：KC3Kai 部分為 MIT License（全文見文末）；wiki 部分為事實性資料，未轉載其文字著作。

---

## 排行榜戰果混淆解碼

- **用途**：`utils/senka-ranking.ts` 的 `decodeRankingPage()` 將 `api_req_ranking/mxltvkpyuklh` 回應中的混淆戰果欄位 `api_wuhnhojjxmke` 還原為實際戰果分數。
- **性質**：演算法依 clean-room 獨立以 TypeScript 重寫，未複製第三方程式碼。
- **參照來源**：poi 外掛 `poi-plugin-senka-calc` 的 `lib/magic.js` —— https://github.com/poooi/plugin-senka-calc ，MIT License，Copyright (c) 2015 Rui（授權全文見文末）。
- **本專案樣本**：`samples/ranking-page-1.json`、`samples/ranking-page-51.json`、`samples/ranking-page-147.json`（三頁共 30 列，經檢驗與遊戲畫面截圖逐列一致，玩家係數皆為 44）。
- **限制**：`api_itslcqtmrxtf`、`api_pbgkfylkbjuy`、`api_pcumlrymlujh` 語意未證實、不使用；無法整除、全頁同分退化或負數結果一律回傳 `null` 不記錄。

---

## 艦型名稱對照（`api_ctype`）

- **用途**：`utils/ship-class.ts` 的全部 140 個図鑑內艦型（`api_ctype`）三語名稱、搜尋別名與第一層基本國籍對照表，供面板調度與艦娘全覽的艦型篩選及欄位顯示使用。
- **參照來源**：KC3Kai kc3-translations `data/en/ctype.json`（陣列索引＝`api_ctype`）—— https://github.com/KC3Kai/kc3-translations ，MIT License，Copyright (c) 2015-2021 KC3改（核對日 2026-11-28），並與 wikiwiki.jp/kancolle 艦娘頁面交叉比對。
- **取用方式**：僅作為日文艦型名稱底本參考，不作為國籍判定依據（例如 `ctype 86` 呂號潛水艦依就役時所屬海軍歸德國 `de`，與 KC3Kai 刻意不同）；繁體中文與英文名稱、搜尋別名及兩層國籍規則由本專案自行編製。

---

## MIT License 全文

上述第 1、2、5、5b、6、7b、8、9、10、11、12（KC3Kai 部分）項均採用 MIT License，
其條款內容相同，全文如下：

```
The MIT License (MIT)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

> 各上游專案的完整原始版權檔請參閱其 repository 內的 `LICENSE`。
