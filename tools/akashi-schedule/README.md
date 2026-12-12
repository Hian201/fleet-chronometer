# akashi-schedule

把 wikiwiki.jp/kancolle「改修表」與 KC3Kai（MIT）的 `src/data/akashi.json` 合成 `utils/akashi-schedule-data.ts`
（裝備 × 曜日 × 第一艦隊二番艦）。查詢在 `utils/akashi-schedule.ts`，產生物勿手改。
同一次執行另由 `cost.py` 從同一份 wiki 快取產生 `utils/akashi-cost-data.ts`（逐星消耗、二番艦與更新配方，規則見
`docs/akashi-cost-plan.md`）；日程產物只在內容改變時才重寫（只差產生日期時保留原檔）。

```bash
python3 tools/akashi-schedule/generate.py            # 有快取就不連網
python3 tools/akashi-schedule/generate.py --offline  # 只讀 tools/akashi-schedule/.cache/
```

- wiki 是主要來源；KC3Kai 固定 commit（`generate.py` 的 `KC3_COMMIT`，上游自 2025-06 起未更新）只用來交叉比對，
  並補 wiki 沒有的裝備（記在 `AKASHI_KC3_ONLY`）。更新 wiki 資料時刪掉 `.cache/wiki-kaishuhyo.html` 重跑；
  換 KC3Kai commit 時一併更新 `THIRD-PARTY-NOTICES.md` 第 12 節。
- 每次執行會印出交叉比對結果（一致／差異筆數與樣本）、wiki 對不到 start2 的艦名／裝備名、旗標未填而略過的列。
  差異不中止：上游新舊不同是預期的，但要看過差異樣本再採用。
- 名稱對照用 `samples/start2-master.json`（NFKC＋不分大小寫、去空白）；對不到的才放進 `generate.py` 的
  `SHIP_ALIASES`／`GEAR_ALIASES`／`FORM_IDS`，每筆註明依據，不做模糊比對。
- 二番艦欄的 tooltip 註記只認 `generate.py` 檔頭列出的語法，遇到其他寫法會中止，要人工確認後再擴充。
- 展開規則：列出的艦名含其後所有改造形態（`api_aftershipid` 與 `api_mst_shipupgrade`，兩者目前完全一致）；
  同一件裝備另外單獨列出較後面的形態時，該形態只採它自己的記載（wiki「表の読み方」例 5）。
  可逆的改装換型成環時（最上改二⇔改二特等），列出環上某一型只含離起點更遠的形態，不含較早或並列的換型；
  較具體的記載用註記排除的形態（日向改「日向改二は不可」）不退回較淺的記載。

## 改修配方（cost.py）

- 輸出 `utils/akashi-cost-data.ts`：每個 wiki「初期」子區塊一筆（段階起訖與消耗、二番艦與曜日、更新目標與更新消耗）。
  消耗品名稱依序對 `utils/item-catalog.ts` 的日文名（道具、資材）與 start2 裝備名；`同装備` 是本裝備。
  `<del>` 內是已作廢的舊值，解析前先移除。段階終點取下一段起點，最後一段到日程產生器的改修上限（預設 ★10）。
- 二番艦的涵蓋範圍與日程相同（整件裝備內較具體的記載優先）；更新資格以二番艦儲存格最右邊的更新欄界定。
  子區塊只有一個有效 ★max 消耗格就直接配對，有多個時以列範圍交集配對，無法唯一對應即回報、不猜。
- 曜日：◯ 進 `days`、`?`／`-`／未辨識符號進 `unknownDays`（不當作開放或關閉）；「※」與帶「更新不可」提示的格子
  視為普通改修可用、只排除本分支當日的更新，沒有提示的「※」要更新欄寫了「曜日で更新先が分岐」並點名該二番艦才這樣解讀。
- 每次執行除日程的輸出外還印出：起始裝備數、子區塊數、有效更新消耗數、帶星更新結果數、未配對名稱、二番艦名稱對不到
  start2（與日程同一份清單，改不了 start2，不計入非零結束）、配對歧義、待確認曜日、已依註記解讀的特殊曜日、語意未明的
  記載，以及配方與日程的二番艦曜日差異（目前只有日程略過的「※」「?」列）。
- **未配對名稱或配對歧義的筆數非零時，檔案照常寫出供檢查，但程式以非零碼結束**；改別名表（`SHIP_ALIASES`／
  `GEAR_ALIASES`／`FORM_IDS`）或人工確認 wiki 寫法後重跑。快照的筆數寫在 `tests/akashi-cost-data.test.ts`，
  更新來源時檢閱差異再改。
