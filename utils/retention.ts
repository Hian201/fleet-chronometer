// 重播保留規則引擎——決定 db.replays 每一場「永久保留 / 在裁剪窗內 / 可裁剪」。
// 純函式、無 chrome.*（設計原則 4：核心零瀏覽器依賴，可獨立編譯用 node 餵資料測試）。
//
// 動機（見 docs/engineering/backup.md「雲端備份與重播保留」）：db.replays 每場存原始戰鬥封包，會隨出擊數線性
// 膨脹（KC3Kai 備份長到 300MB＋的同源資料）。但玩家的取捨是「大部分週回/路過場是耗材、
// 少數關鍵場是紀念品」，所以先判斷哪些該永久保護，剩下的才進「最近一段時間」的裁剪窗。
//
// 保留判定（由上而下，任一命中即保留）：
//   1. pinned    ── 手動 ★ 釘選（涵蓋任何無法用規則描述的紀念場）
//   2. newShip   ── 有 master ID＋首次 auto 觀測 event 順序可證明的首次持有掉落
//   3. cleared   ── 斬殺（這場擊破了海域量表；SortieLogRow.cleared）
//   4. eventBoss ── 活動海域（diff>0）的 boss 場（範圍較寬，可關）
//   5. uncleared ── 所屬海域「目前尚未通關」＝攻略中，過程場也先全留（含索敵/routing 確認）
//   6. recent    ── 以上皆非，但在裁剪窗內（最近 N 天，且保底最近 N 場）
//   其餘 → prune（可裁剪）
import type { ReplayRow, ShipObtainedRow, SortieLogRow } from './db';
import { DAY_MS } from './date-format';

export type KeepReason = 'pinned' | 'newShip' | 'cleared' | 'eventBoss' | 'uncleared' | 'recent';

export interface RetentionConfig {
    keepRecentDays: number;    // 未保護場次保留天數（預設 45，足以覆蓋一次活動全期）
    keepRecentCount: number;   // 保底：無論多舊都留最近 N 場（避免久違回歸者被清光）
    protectNewShip: boolean;
    protectCleared: boolean;
    protectEventBoss: boolean;
    protectUncleared: boolean;
}

export const DEFAULT_RETENTION: RetentionConfig = {
    keepRecentDays: 45,
    keepRecentCount: 30,
    protectNewShip: true,
    protectCleared: true,
    protectEventBoss: true,
    protectUncleared: true,
};

export interface RetentionDecision {
    sortieKey: number;
    keep: boolean;
    reason: KeepReason | null;   // keep=true 時為保留原因；keep=false 時為 null
}

// 一次出擊（sortieKey）可能有多筆 SortieLogRow（每個戰鬥/空襲節點一筆），聚合成單場屬性。
interface SortieAgg {
    boss: boolean;
    cleared: boolean;
}

function aggregateSorties(sorties: SortieLogRow[]): Map<number, SortieAgg> {
    const m = new Map<number, SortieAgg>();
    for (const s of sorties) {
        let a = m.get(s.sortieKey);
        if (!a) { a = { boss: false, cleared: false }; m.set(s.sortieKey, a); }
        if (s.boss) a.boss = true;
        if (s.cleared) a.cleared = true;
    }
    return m;
}

function isPositiveSafeInteger(value: unknown): value is number {
    return Number.isSafeInteger(value) && (value as number) > 0;
}

// 新船場：結算當下記下 dropNew 的列直接照用（與面板 Drop 晶片同一判準：打撈當下鎮守府沒有
// 這條艦線）；缺 dropNew 的舊紀錄退回 firstOwnedDropKeys() 推算，只保護得到第一次入手那一場。
export function newShipSortieKeys(
    sorties: SortieLogRow[],
    shipObtained: ShipObtainedRow[],
): Set<number> {
    const keys = new Set<number>();
    const legacy: SortieLogRow[] = [];
    for (const sortie of sorties) {
        if (typeof sortie.dropNew !== 'boolean') legacy.push(sortie);
        else if (sortie.dropNew && sortie.kind === 'battle' && isPositiveSafeInteger(sortie.sortieKey)) {
            keys.add(sortie.sortieKey);
        }
    }
    for (const key of firstOwnedDropKeys(legacy, shipObtained)) keys.add(key);
    return keys;
}

// 舊紀錄的「真正首次持有的新船」推算：每個 master ID 先取 api_id 最小的收藏紀錄（api_id 是艦實例的
// 入手順序），再要求該筆是 auto 且具可靠 raw event ID。最後只關聯 observation 前、相同
// dropMst、event ID 最大的 battle-result。任何舊欄位缺失或 baseline/manual 證據都不猜測。
export function firstOwnedDropKeys(
    sorties: SortieLogRow[],
    shipObtained: ShipObtainedRow[],
): Set<number> {
    const firstOwnedByMst = new Map<number, ShipObtainedRow>();
    for (const row of [...shipObtained].sort((left, right) => left.id - right.id)) {
        if (!isPositiveSafeInteger(row.id) || !isPositiveSafeInteger(row.mst)
            || firstOwnedByMst.has(row.mst)) continue;
        firstOwnedByMst.set(row.mst, row);
    }

    // 單趟掃過 sorties，依 dropMst 分組（只收有首次持有紀錄的 mst），再於組內找 observedEventId 之前
    // eventId 最大者；組內維持原順序，eventId 相同時仍留先出現者，與逐艦重掃整份 sorties 等價。
    const keys = new Set<number>();
    const byMst = new Map<number, SortieLogRow[]>();
    for (const sortie of sorties) {
        if (sortie.kind !== 'battle' || !isPositiveSafeInteger(sortie.eventId)
            || sortie.dropMst === undefined || !firstOwnedByMst.has(sortie.dropMst)) continue;
        const list = byMst.get(sortie.dropMst);
        if (list) list.push(sortie); else byMst.set(sortie.dropMst, [sortie]);
    }
    for (const [mst, firstOwned] of firstOwnedByMst) {
        if (firstOwned.source !== 'auto' || !isPositiveSafeInteger(firstOwned.observedEventId)) continue;
        let nearest: SortieLogRow | undefined;
        for (const sortie of byMst.get(mst) ?? []) {
            if (sortie.eventId >= firstOwned.observedEventId) continue;
            if (!nearest || sortie.eventId > nearest.eventId) nearest = sortie;
        }
        if (nearest) keys.add(nearest.sortieKey);
    }
    return keys;
}

// 決定每一場的去留。
//   replays        ── db.replays 全量
//   sorties        ── db.sorties 全量（提供 boss/cleared/dropMst，join by sortieKey）
//   shipObtained   ── db.shipObtained 全量（缺 dropNew 的舊紀錄靠它推算首次持有）
//   unclearedMaps  ── 目前尚未通關的海域字串集合（如 '61-5'），來自當前 GameState.mapGauges；
//                     不在此集合＝已通關或該圖已不在 mapinfo（活動結束）→ 過程場可老化
//   now            ── 現在時間（ms），裁剪窗基準
export function planRetention(
    replays: ReplayRow[],
    sorties: SortieLogRow[],
    shipObtained: ShipObtainedRow[],
    unclearedMaps: Set<string>,
    cfg: RetentionConfig,
    now: number,
): RetentionDecision[] {
    const agg = aggregateSorties(sorties);
    const newShipKeys = cfg.protectNewShip ? newShipSortieKeys(sorties, shipObtained) : new Set<number>();
    const windowStart = now - cfg.keepRecentDays * DAY_MS;

    // 先算保護原因；未受保護者收集起來，之後套「最近 N 天／保底 N 場」。
    const decisions: RetentionDecision[] = [];
    const unprotected: ReplayRow[] = [];
    for (const r of replays) {
        const a = agg.get(r.sortieKey);
        const mapStr = `${r.world}-${r.mapnum}`;
        let reason: KeepReason | null = null;
        if (r.pinned) reason = 'pinned';
        else if (newShipKeys.has(r.sortieKey)) reason = 'newShip';
        else if (cfg.protectCleared && a?.cleared) reason = 'cleared';
        else if (cfg.protectEventBoss && r.diff > 0 && a?.boss) reason = 'eventBoss';
        else if (cfg.protectUncleared && unclearedMaps.has(mapStr)) reason = 'uncleared';

        if (reason) decisions.push({ sortieKey: r.sortieKey, keep: true, reason });
        else unprotected.push(r);
    }

    // 未保護：最近 keepRecentDays 天內保留；另保底保留最近 keepRecentCount 場（不論多舊）。
    const byRecent = [...unprotected].sort((a, b) => b.ts - a.ts);
    const flooredKeys = new Set(byRecent.slice(0, cfg.keepRecentCount).map(r => r.sortieKey));
    for (const r of unprotected) {
        const keep = r.ts >= windowStart || flooredKeys.has(r.sortieKey);
        decisions.push({ sortieKey: r.sortieKey, keep, reason: keep ? 'recent' : null });
    }
    return decisions;
}

/** 從 planRetention 決策取出可裁剪的 sortieKey（刪除路徑應用當場結果，勿快取）。 */
export function prunableSortieKeys(decisions: RetentionDecision[]): number[] {
    return decisions.filter(d => !d.keep).map(d => d.sortieKey);
}

/** 當場重算可裁剪 keys（UI 統計可快取；bulkDelete 必須用這支的回傳值）。 */
export function computePrunableKeys(
    replays: ReplayRow[],
    sorties: SortieLogRow[],
    shipObtained: ShipObtainedRow[],
    unclearedMaps: Set<string>,
    cfg: RetentionConfig,
    now: number,
): number[] {
    return prunableSortieKeys(
        planRetention(replays, sorties, shipObtained, unclearedMaps, cfg, now),
    );
}
