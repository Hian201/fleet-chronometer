import { describe, expect, it } from 'vitest';
import { captureItemUse, readItemUse } from '../utils/item-use-capture';
import type { ItemUseRow } from '../utils/db';

function memoryTable() {
    const rows = new Map<number, ItemUseRow>();
    return {
        rows,
        itemUse: {
            async put(row: ItemUseRow) {
                rows.set(row.eventId, row);
            },
        },
    };
}

describe('readItemUse', () => {
    it('讀取 8 項 api_material、api_getitem 與正整數 exchangeType', () => {
        const row = readItemUse({
            id: 101,
            ts: 1_733_700_000_000,
            path: 'api_req_member/itemuse',
            req: { api_useitem_id: '57', api_exchange_type: '2', api_force_flag: '1' },
            api: {
                api_caution_flag: 0,
                api_flag: 2,
                api_getitem: [null],
                api_material: [300, 300, 300, 300, 0, 2, 0, 0],
            },
        });
        expect(row).toEqual({
            eventId: 101,
            ts: 1_733_700_000_000,
            itemId: 57,
            exchangeType: 2,
            m: [300, 300, 300, 300, 0, 2, 0, 0],
            got: [],
        });
    });

    it('api_caution_flag 為 1 或 api_data 為 null 時不記（尚未消費／無內容）', () => {
        expect(readItemUse({
            id: 102, ts: 1_000, path: 'api_req_member/itemuse',
            req: { api_useitem_id: '57', api_exchange_type: '2', api_force_flag: '0' },
            api: { api_caution_flag: 1 },
        })).toBeNull();
        expect(readItemUse({
            id: 103, ts: 1_000, path: 'api_req_member/itemuse',
            req: { api_useitem_id: '57', api_exchange_type: '2', api_force_flag: '0' },
            api: { api_caution_flag: '1' },
        })).toBeNull();
        expect(readItemUse({
            id: 104, ts: 1_000, path: 'api_req_member/itemuse',
            req: { api_useitem_id: '63' },
            api: null,
        })).toBeNull();
    });

    it('純換道具／裝備或無 api_material 時仍保留列與 got 原始清單，exchangeType 非正整數省略', () => {
        const row = readItemUse({
            id: 105,
            ts: 2_000,
            path: 'api_req_member/itemuse',
            req: { api_useitem_id: '57', api_exchange_type: '0' },
            api: {
                api_caution_flag: 0,
                api_flag: 1,
                api_getitem: [
                    { api_usemst: 6, api_mst_id: 58, api_getcount: 1 },
                    { api_usemst: 2, api_mst_id: 120, api_getcount: 1, api_slotitem: { api_id: 999 } },
                ],
            },
        });
        expect(row).toEqual({
            eventId: 105,
            ts: 2_000,
            itemId: 57,
            m: null,
            got: [[6, 58, 1], [2, 120, 1]],
        });
    });

    it('api_material 長度不符 8、含負數或非整數時 m 記 null（不記半套）', () => {
        for (const bad of [[1, 2, 3, 4], [0, 0, 0, 0, -1, 0, 0, 0], [0, 0, 0, 0, 1.5, 0, 0, 0], 'bad']) {
            const row = readItemUse({
                id: 106, ts: 3_000, path: 'api_req_member/itemuse',
                req: { api_useitem_id: '60' },
                api: { api_material: bad, api_getitem: { api_usemst: 5, api_mst_id: 59, api_getcount: 1 } },
            });
            expect(row).toEqual({
                eventId: 106, ts: 3_000, itemId: 60, m: null, got: [[5, 59, 1]],
            });
        }
    });

    it('非目標 path 或無效 api_useitem_id 回 null', () => {
        expect(readItemUse({
            id: 107, ts: 1_000, path: 'api_req_member/itemuse_cond',
            req: { api_useitem_id: '57' }, api: { api_material: [0, 0, 0, 0, 0, 0, 0, 0] },
        })).toBeNull();
        expect(readItemUse({
            id: 108, ts: 1_000, path: 'api_req_member/itemuse',
            req: { api_useitem_id: '0' }, api: {},
        })).toBeNull();
    });
});

describe('captureItemUse', () => {
    it('同一 eventId 重複寫入冪等', async () => {
        const tables = memoryTable();
        const event = {
            id: 77, ts: 5_000, path: 'api_req_member/itemuse',
            req: { api_useitem_id: '68', api_exchange_type: '32' },
            api: { api_material: [0, 0, 0, 0, 0, 0, 3, 1], api_getitem: [null] },
        };
        await captureItemUse(tables, event);
        await captureItemUse(tables, event);
        expect([...tables.rows.values()]).toEqual([{
            eventId: 77, ts: 5_000, itemId: 68, exchangeType: 32,
            m: [0, 0, 0, 0, 0, 0, 3, 1], got: [],
        }]);
    });
});
