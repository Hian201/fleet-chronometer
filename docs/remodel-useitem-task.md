# 獨立任務：裝備更新失敗時的特殊道具扣抵

**狀態為待查證。** 此問題影響共用道具庫存。範圍限於確認更新失敗時的特殊道具消耗，以及證據充分後修正狀態層與測試。改修試算頁不另行調整餘額。

## 現況與證據

[GameState.applyUseItemDelta()](../utils/state.ts) 暫存確認畫面的兩組特殊道具需求，收到同配方、同本體的 `remodel_slot` 後不分成敗扣除。[道具庫存測試](../tests/item-inventory.test.ts) 以失敗時戰鬥詳報從 5 減至 3 為預期。這是現行程式契約。

[攻略 Wiki 改修表](https://wikiwiki.jp/kancolle/改修表)「表の読み方」記載更新失敗不消耗戰鬥詳報等特殊道具，2026-11-24 快取原文仍為「更新に失敗した場合は消費されない」。[失敗樣本](../samples/remodel_2.json)含 `api_use_slot_id` 與 `api_after_material`，沒有特殊道具前後餘額，無法證明戰鬥詳報的扣抵。戰鬥糧食、秋刀魚罐頭按消耗裝備處理，與 `useitem` 分開核對。

## 外部實作初查與待查項目

- [KC3Kai 的 Kcsapi.js](https://github.com/KC3Kai/KC3Kai/blob/master/src/library/modules/Kcsapi.js) 在 `api_req_kousyou/remodel_slot` 處理器中，對兩個需求欄位的工廠資源（ID 104）按配方扣除，該段未見成功條件。未看到戰鬥詳報（ID 78）的同類處理，不能將 ID 104 的作法套用至所有道具。
- [ElectronicObserver 的 MaterialData.cs](https://github.com/andanteyk/ElectronicObserver/blob/master/ElectronicObserver/Data/MaterialData.cs) 在改修回應中更新八項資材，該分支未涵蓋特殊道具。需續查道具庫存更新及後續完整清單校正，區分「未追蹤」與「已確認不消耗」。andanteyk 原庫已停止更新，續查改看仍在維護的 ElectronicObserverEN 分支。兩專案的連結於定案時改為固定 commit，避免 `master` 變動後無法重現。

## 驗收範圍

1. 先追查兩專案的特殊道具增減與重新同步流程，記錄實際版本、檔案及成敗判斷。比對已有去識別樣本中同配方、同本體的確認畫面、結果與前後道具庫存，排除期間其他道具異動。不同道具分開判定。
2. 若證據支持修改，統一修正狀態層、相關測試及工程文件。覆蓋成功、失敗、取消、配方或本體不符、兩組道具、重複結果與完整庫存重新同步。每次結果均須清理暫存，不能讓下一次沿用。
3. 不改動依回應處理的消耗裝備、八項資材與改修進度。以樣本、相關 Vitest 及 `npm run check` 驗證。證據不足時列明缺少的佐證，保留現行契約，不宣稱已修復。
