import type { KcDb } from './db';

/**
 * 從本事件之前最近一次母港封包查該艦的修復所需毫秒數（nyukyo/start 回應本身不帶）。
 * 事件可能延後處理，屆時較新的母港封包已經保存，所以只看 ID 小於本事件的。查不到回 0。
 */
export async function lookupNdockTime(
    db: Pick<KcDb, 'events'>,
    shipId: number,
    beforeEventId: number,
): Promise<number> {
    if (!shipId) return 0;
    const port = await db.events.where('path').equals('api_port/port')
        .and(event => event.id! < beforeEventId).last();
    const ships = (port?.api as { api_ship?: Array<{ api_id?: number; api_ndock_time?: number }> } | undefined)?.api_ship;
    const ship = Array.isArray(ships) ? ships.find(s => s?.api_id === shipId) : undefined;
    return Number(ship?.api_ndock_time ?? 0);
}
