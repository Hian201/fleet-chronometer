import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { KcDb } from '../utils/db';
import { captureShipObtained } from '../utils/ship-obtained';

const databases: KcDb[] = [];
let serial = 0;

function createDb() {
    const database = new KcDb(`kc-ship-obtained-test-${Date.now()}-${serial++}`);
    databases.push(database);
    return database;
}

// 測試用艦線：500／501 同一條（睦月／睦月改），其餘原樣。
const baseOf = (mst: number | undefined) => mst == null || mst <= 0 ? null : mst === 501 ? 500 : mst;

function port(...ships: Array<{ api_id: number; api_ship_id: number }>) {
    return { api_ship: ships };
}

afterEach(async () => {
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

describe('background ship-obtained capture', () => {
    it('baseline 與後續 auto observation 都保存正在處理的 raw event ID', async () => {
        const database = createDb();
        await captureShipObtained(database.shipObtained, 10, 1_726_000_000_010, port(
            { api_id: 101, api_ship_id: 500 },
        ), baseOf);
        await captureShipObtained(database.shipObtained, 12, 1_726_000_000_012, port(
            { api_id: 101, api_ship_id: 500 },
            { api_id: 102, api_ship_id: 124 },
        ), baseOf);

        expect(await database.shipObtained.orderBy('id').toArray()).toEqual([
            { id: 101, mst: 500, obtainedTs: null, source: null, observedEventId: 10 },
            { id: 102, mst: 124, obtainedTs: 1_726_000_000_012, source: 'auto', observedEventId: 12 },
        ]);
    });

    it('相同 raw event retry 不新增或覆寫 ship-obtained row', async () => {
        const database = createDb();
        const api = port({ api_id: 101, api_ship_id: 500 });

        await captureShipObtained(database.shipObtained, 10, 1_726_000_000_010, api, baseOf);
        await captureShipObtained(database.shipObtained, 10, 1_726_000_000_010, api, baseOf);

        expect(await database.shipObtained.count()).toBe(1);
        expect(await database.shipObtained.get(101)).toEqual({
            id: 101, mst: 500, obtainedTs: null, source: null, observedEventId: 10,
        });
    });

    it('既有舊 row 缺少 observedEventId 時保持原樣，不猜測回填', async () => {
        const database = createDb();
        await database.shipObtained.put({ id: 101, mst: 500, obtainedTs: null, source: null });

        await captureShipObtained(database.shipObtained, 20, 1_726_000_000_020, port(
            { api_id: 101, api_ship_id: 500 },
        ), baseOf);

        expect(await database.shipObtained.get(101)).toEqual({
            id: 101, mst: 500, obtainedTs: null, source: null,
        });
    });

    it('回港時刪掉已離開、又不是該艦線第一筆的紀錄；港內重複艦、艦線第一筆與手填列保留', async () => {
        const database = createDb();
        await database.shipObtained.bulkPut([
            { id: 101, mst: 500, obtainedTs: null, source: null, observedEventId: 1 },   // 睦月第一艘，已拆
            { id: 102, mst: 500, obtainedTs: 2, source: 'auto', observedEventId: 2 },    // 睦月第二艘，已餵
            { id: 103, mst: 500, obtainedTs: 3, source: 'auto', observedEventId: 3 },    // 睦月第三艘，在港
            { id: 104, mst: 500, obtainedTs: 4, source: 'manual' },                      // 睦月第四艘，手填，已拆
            { id: 105, mst: 124, obtainedTs: 5, source: 'auto', observedEventId: 5 },    // 鈴谷第一艘，已轟沈
            { id: 107, mst: 124, obtainedTs: 7, source: 'auto', observedEventId: 7 },    // 鈴谷第二艘，已拆
            { id: 108, mst: 501, obtainedTs: 8, source: 'auto', observedEventId: 8 },    // 睦月改：同艦線，已餵
            { id: 109, mst: 500, obtainedTs: 9, source: 'auto', observedEventId: 9 },    // 睦月第五艘，在港（重複艦）
        ]);

        await captureShipObtained(database.shipObtained, 20, 1_726_000_000_020, port(
            { api_id: 103, api_ship_id: 501 },
            { api_id: 106, api_ship_id: 600 },
            { api_id: 109, api_ship_id: 500 },
        ), baseOf);

        expect((await database.shipObtained.orderBy('id').primaryKeys())).toEqual([101, 103, 104, 105, 106, 109]);
    });

    it('沒有主檔（無法判斷艦線）時不清理', async () => {
        const database = createDb();
        await database.shipObtained.bulkPut([
            { id: 101, mst: 500, obtainedTs: null, source: null, observedEventId: 1 },
            { id: 102, mst: 500, obtainedTs: 2, source: 'auto', observedEventId: 2 },
        ]);

        await captureShipObtained(database.shipObtained, 20, 1_726_000_000_020, port(
            { api_id: 103, api_ship_id: 500 },
        ), null);

        expect(await database.shipObtained.orderBy('id').primaryKeys()).toEqual([101, 102, 103]);
    });

    it('名冊有不合格的艦實例時不清理', async () => {
        const database = createDb();
        await database.shipObtained.bulkPut([
            { id: 101, mst: 500, obtainedTs: null, source: null, observedEventId: 1 },
            { id: 102, mst: 500, obtainedTs: 2, source: 'auto', observedEventId: 2 },
        ]);

        await captureShipObtained(database.shipObtained, 20, 1_726_000_000_020, {
            api_ship: [{ api_id: 103, api_ship_id: 500 }, { api_id: 0, api_ship_id: 500 }],
        }, baseOf);

        expect(await database.shipObtained.orderBy('id').primaryKeys()).toEqual(expect.arrayContaining([101, 102]));
    });
});
