// utils/ndock-time.ts：入渠開始延後處理時，修理時間只取本事件之前的母港封包。
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { KcDb, type ApiEventRow } from '../utils/db';
import { lookupNdockTime } from '../utils/ndock-time';

const databases: KcDb[] = [];
afterEach(async () => {
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

const port = (id: number, ndockTime: number): ApiEventRow => ({
    id, ts: id, path: 'api_port/port', req: {}, postProcessState: 'done',
    api: { api_ship: [{ api_id: 7, api_ndock_time: ndockTime }] },
});

describe('lookupNdockTime', () => {
    it('取本事件之前最近一筆母港，不看之後已保存的母港', async () => {
        const db = new KcDb(`kc-ndock-time-test-${Date.now()}`);
        databases.push(db);
        await db.events.bulkAdd([port(100, 600_000), { id: 101, ts: 101, path: 'api_req_nyukyo/start', req: {}, api: {} }, port(102, 0)]);

        expect(await lookupNdockTime(db, 7, 101)).toBe(600_000);
        expect(await lookupNdockTime(db, 7, 103)).toBe(0);
        expect(await lookupNdockTime(db, 8, 101)).toBe(0);
        expect(await lookupNdockTime(db, 7, 100)).toBe(0);
        expect(await lookupNdockTime(db, 0, 101)).toBe(0);
    });
});
