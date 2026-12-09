// 本機觀測到的道具使用與兌換（api_req_member/itemuse：勳章、禮物箱、季節道具等）。
//
// 為什麼落在 background 而不是 EventProjector：道具兌換不依賴 GameState 上下文；
// 面板沒開的那幾天若漏記，分帳就只能落在「未歸因」。與 resources、questObserved 同層，
// 主鍵為來源 raw event id，put 冪等。
//
// 欄位依據（依 clean-room 獨立實作，見 THIRD-PARTY-NOTICES.md）：
//   · KC3Kai src/library/modules/Kcsapi.js（`api_req_member/itemuse`）
//   · ElectronicObserver ElectronicObserver/Other/Information/apilist.txt（`api_req_member/itemuse`）
import type { ItemUseRow } from './db';

export interface ItemUseTables {
    itemUse: { put(row: ItemUseRow): PromiseLike<unknown> };
}

export interface ItemUseEvent {
    id: number;
    ts: number;
    path: string;
    req?: Record<string, string>;
    api?: unknown;
}

const isNonNegSafeInt = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function readObtainedMaterials(api: Record<string, unknown>): number[] | null {
    const raw = api.api_material;
    if (!Array.isArray(raw) || raw.length !== 8 || !raw.every(isNonNegSafeInt)) return null;
    return [...raw];
}

function readGotItems(api: Record<string, unknown>): [number, number, number][] {
    const raw = api.api_getitem;
    if (raw === undefined || raw === null) return [];
    const list = Array.isArray(raw) ? raw : [raw];
    const got: [number, number, number][] = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const item = entry as Record<string, unknown>;
        if (!isNonNegSafeInt(item.api_usemst) || !isNonNegSafeInt(item.api_mst_id) || !isNonNegSafeInt(item.api_getcount)) {
            continue;
        }
        got.push([item.api_usemst, item.api_mst_id, item.api_getcount]);
    }
    return got;
}

/**
 * 解析一筆 `api_req_member/itemuse` 事件。
 * - `api_data` 為 null（例：司令部要員）或 `api_caution_flag === 1`（上限確認尚未消費）時回 null。
 * - 其餘已執行的兌換一律回傳（含 `api_material` 缺席或全 0 者），保存 `got` 供日後重解讀。
 */
export function readItemUse(event: ItemUseEvent): ItemUseRow | null {
    if (event.path !== 'api_req_member/itemuse') return null;
    if (!event.api || typeof event.api !== 'object' || Array.isArray(event.api)) return null;
    const api = event.api as Record<string, unknown>;
    if (api.api_caution_flag === 1 || api.api_caution_flag === '1') return null;

    const itemId = Number(event.req?.api_useitem_id);
    if (!Number.isSafeInteger(itemId) || itemId < 1) return null;

    const rawExchange = event.req?.api_exchange_type;
    const parsedExchange = rawExchange === undefined ? NaN : Number(rawExchange);
    const exchangeType = Number.isSafeInteger(parsedExchange) && parsedExchange > 0 ? parsedExchange : undefined;

    return {
        eventId: event.id,
        ts: event.ts,
        itemId,
        ...(exchangeType === undefined ? {} : { exchangeType }),
        m: readObtainedMaterials(api),
        got: readGotItems(api),
    };
}

export async function captureItemUse(tables: ItemUseTables, event: ItemUseEvent): Promise<void> {
    const row = readItemUse(event);
    if (!row) return;
    await tables.itemUse.put(row);
}
