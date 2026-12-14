import type { ShipObtainedRow } from './db';

interface ShipObtainedTable {
    count(): PromiseLike<number>;
    toArray(): PromiseLike<ShipObtainedRow[]>;
    bulkPut(rows: ShipObtainedRow[]): PromiseLike<unknown>;
    bulkDelete(keys: number[]): PromiseLike<unknown>;
}

const isPositiveSafeInteger = (value: unknown): value is number =>
    Number.isSafeInteger(value) && (value as number) > 0;

// api_port/port 的入手紀錄投影。呼叫端傳入已保存的 raw event ID，讓 retention 能用確定的
// 事件順序關聯前一筆 battle-result。既有 row 絕不補猜 observedEventId；同事件 retry 由
// api_id 主鍵與 known set 保持冪等。
//
// 用途只有兩個：艦娘全覽顯示港內艦的入手日，以及缺 SortieLogRow.dropNew 的舊打撈紀錄推算
// 「每條艦線第一次入手的那一撈」（drop-new-ship.ts，打撈紀錄與重播保護共用）。所以每次回港
// 只留港內的艦（含重複艦）、每條艦線的第一筆（api_id 最小，與推算取法相同）與玩家手填的列，
// 其餘已拆解、餵掉或轟沈的列刪除；api_id 不重複使用，刪掉的艦不會再出現。
// baseOf 由呼叫端以 start2 主檔提供；沒有主檔（傳 null）時無法判斷艦線，這次不清理。
export async function captureShipObtained(
    table: ShipObtainedTable,
    observedEventId: number,
    ts: number,
    api: any,
    baseOf: ((masterId: number | undefined) => number | null) | null,
): Promise<void> {
    if (!Number.isSafeInteger(observedEventId) || observedEventId <= 0) {
        throw new Error(`無效的 ship-obtained observation event ID：${observedEventId}`);
    }
    const ships = api?.api_ship;
    if (!Array.isArray(ships) || !ships.length) return;
    if ((await table.count()) === 0) {
        await table.bulkPut(ships.map((ship: any) => ({
            id: ship.api_id,
            mst: ship.api_ship_id,
            obtainedTs: null,
            source: null,
            observedEventId,
        })));
        return;
    }

    const existing = await table.toArray();
    const known = new Set(existing.map(row => row.id));
    const fresh: ShipObtainedRow[] = ships
        .filter((ship: any) => !known.has(ship.api_id))
        .map((ship: any) => ({
            id: ship.api_id,
            mst: ship.api_ship_id,
            obtainedTs: ts,
            source: 'auto',
            observedEventId,
        }));
    if (fresh.length) await table.bulkPut(fresh);

    // 名冊有任一筆不像艦實例時，不能確定誰已離開，這次不清理。
    if (!baseOf || !ships.every((ship: any) => isPositiveSafeInteger(ship?.api_id))) return;
    const owned = new Set<number>(ships.map((ship: any) => ship.api_id));
    const firstByBase = new Map<number, number>();
    for (const row of [...existing, ...fresh].sort((left, right) => left.id - right.id)) {
        if (!isPositiveSafeInteger(row.id) || !isPositiveSafeInteger(row.mst)) continue;
        const base = baseOf(row.mst);
        if (base == null || firstByBase.has(base)) continue;
        firstByBase.set(base, row.id);
    }
    const firsts = new Set(firstByBase.values());
    // 艦線查不到（主檔還沒有這個 mst）的列不刪。
    const departed = existing
        .filter(row => isPositiveSafeInteger(row.id) && isPositiveSafeInteger(row.mst)
            && baseOf(row.mst) != null
            && !owned.has(row.id) && !firsts.has(row.id) && row.source !== 'manual')
        .map(row => row.id);
    if (departed.length) await table.bulkDelete(departed);
}
