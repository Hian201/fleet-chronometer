import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    ALARM_SCHEDULE_META_KEY,
    clearNdockAlarm,
    handleAlarmFired,
    missionAlarmName,
    ndockAlarmName,
    replaceCondAlarms,
    replacePortAlarms,
    restoreAlarmsOnStartup,
    scheduleMissionAlarm,
    scheduleNdockStartAlarm,
    syncNdockSnapshotAlarms,
    type AlarmBackend,
    type AlarmHandle,
    type AlarmSyncHandlers,
} from '../utils/alarm-schedule';
import { BackgroundIngestionLifecycle } from '../utils/background-ingestion-lifecycle';
import { buildFullEnvelope, restoreBackup } from '../utils/backup';
import { KcDb, type SortieBillRow } from '../utils/db';

const MIN = 60_000;
const BASE_NOW = 1_795_700_000_000;
const databases: KcDb[] = [];
let serial = 0;

function createDb(): KcDb {
    const database = new KcDb(`kc-alarm-schedule-test-${Date.now()}-${serial++}`);
    databases.push(database);
    return database;
}

class MemoryAlarmBackend implements AlarmBackend {
    readonly map = new Map<string, number>();
    failNextCreate: Error | null = null;
    failNextClear: Error | null = null;

    async getAll(): Promise<AlarmHandle[]> {
        return [...this.map.entries()].map(([name, scheduledTime]) => ({ name, scheduledTime }));
    }

    async create(name: string, alarmInfo: { when: number }): Promise<void> {
        if (this.failNextCreate) {
            const err = this.failNextCreate;
            this.failNextCreate = null;
            throw err;
        }
        this.map.set(name, alarmInfo.when);
    }

    async clear(name: string): Promise<boolean> {
        if (this.failNextClear) {
            const err = this.failNextClear;
            this.failNextClear = null;
            throw err;
        }
        return this.map.delete(name);
    }

    async clearAll(): Promise<void> {
        this.map.clear();
    }
}

function createHarness(initialNow = BASE_NOW) {
    let currentNow = initialNow;
    const alarms = new MemoryAlarmBackend();
    const notifications: Array<{ message: string; id?: string }> = [];
    const handlers: AlarmSyncHandlers = {
        alarms,
        now: () => currentNow,
        async notifyNow(message, notificationId) {
            notifications.push({ message, id: notificationId });
        },
    };
    return {
        alarms,
        notifications,
        handlers,
        setNow(next: number) { currentNow = next; },
    };
}

afterEach(async () => {
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

describe('alarm-schedule 持久化與跨重啟還原', () => {
    it('入渠原訂絕對時間於重啟後不延後，並可用 ndock 快照校正與 speedchange 清除', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);
        const eventTs = BASE_NOW - 10 * MIN;
        const repairMs = 40 * MIN;
        const expectedWhen = eventTs + repairMs;

        await scheduleNdockStartAlarm(db, 1, expectedWhen, harness.handlers);
        expect(harness.alarms.map.get(ndockAlarmName(1))).toBe(expectedWhen);

        // 模擬瀏覽器重啟：瀏覽器 alarms 清空，時間往後推進 15 分鐘。
        await harness.alarms.clearAll();
        harness.setNow(BASE_NOW + 15 * MIN);
        await restoreAlarmsOnStartup(db, harness.handlers);

        // 必須沿用原訂時刻，不得重新往後延。
        expect(harness.alarms.map.get(ndockAlarmName(1))).toBe(expectedWhen);

        // 收到伺服器 ndock 快照微調校正、之後 speedchange 清除。
        const serverWhen = expectedWhen - 5_000;
        await syncNdockSnapshotAlarms(db, [{ api_id: 1, api_state: 1, api_complete_time: serverWhen }], harness.handlers);
        expect(harness.alarms.map.get(ndockAlarmName(1))).toBe(serverWhen);

        await clearNdockAlarm(db, 1, harness.handlers);
        expect(harness.alarms.map.has(ndockAlarmName(1))).toBe(false);
        const row = await db.meta.get(ALARM_SCHEDULE_META_KEY);
        expect(row && 'entries' in row ? row.entries : []).toEqual([]);
    });

    it('db.meta 寫入成功但瀏覽器 alarms.create/clear 失敗時，下次還原會以 db.meta 對帳校正', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);

        // 先存在一個即將被取代／清除的殘留鬧鐘與舊排程。
        const missionCompleteAt = BASE_NOW + 30 * MIN;
        await scheduleMissionAlarm(db, 2, missionCompleteAt, harness.handlers);

        // 瀏覽器 API 暫時失敗：寫入 db.meta 成功，但 alarms.create 與 alarms.clear 失敗。
        const dockWhen = BASE_NOW + 25 * MIN;
        harness.alarms.failNextCreate = new Error('create failed');
        await expect(scheduleNdockStartAlarm(db, 1, dockWhen, harness.handlers)).rejects.toThrow('create failed');

        harness.alarms.failNextClear = new Error('clear failed');
        await expect(scheduleMissionAlarm(db, 2, BASE_NOW + 30_000, harness.handlers)).rejects.toThrow('clear failed');
        // 手動留一個錯時刻的殘留鬧鐘與多餘鬧鐘測試對帳能力。
        harness.alarms.map.set(ndockAlarmName(1), dockWhen + 20_000);
        harness.alarms.map.set('多餘殘留鬧鐘', BASE_NOW + 10 * MIN);

        await restoreAlarmsOnStartup(db, harness.handlers);

        expect(harness.alarms.map.get(ndockAlarmName(1))).toBe(dockWhen);
        expect(harness.alarms.map.has(missionAlarmName(2))).toBe(false);
        expect(harness.alarms.map.has('多餘殘留鬧鐘')).toBe(false);
    });

    it('舊版升級尚無 alarm-schedule 時走母港快照回退，並扣除後續變更事件與已通知遠征', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);

        const deck2CompleteAt = BASE_NOW + 20 * MIN;
        const deck3CompleteAt = BASE_NOW + 45 * MIN;
        const dock1CompleteAt = BASE_NOW + 35 * MIN;
        const dock2CompleteAt = BASE_NOW + 50 * MIN;
        const portEventId = await db.events.add({
            ts: BASE_NOW - 5 * MIN,
            path: 'api_port/port',
            api: {
                api_deck_port: [
                    { api_mission: [0, 0, 0, 0] },
                    { api_mission: [1, 2, deck2CompleteAt, 0] },
                    { api_mission: [1, 5, deck3CompleteAt, 0] },
                    { api_mission: [0, 0, 0, 0] },
                ],
                api_ndock: [
                    { api_id: 1, api_state: 1, api_complete_time: dock1CompleteAt },
                    { api_id: 2, api_state: 1, api_complete_time: dock2CompleteAt },
                ],
            },
            req: {},
        }) as number;

        await db.snapshot.put({
            path: 'api_port/port',
            ts: BASE_NOW - 5 * MIN,
            eventId: portEventId,
            api: (await db.events.get(portEventId))!.api,
            req: {},
        });

        // 快照之後的變更：第 1 渠用了高速修復、第 3 艦隊強制回港取消、第 2 艦隊已通知過。
        await db.events.add({
            ts: BASE_NOW - 3 * MIN,
            path: 'api_req_nyukyo/speedchange',
            api: {},
            req: { api_ndock_id: '1' },
        });
        await db.events.add({
            ts: BASE_NOW - 2 * MIN,
            path: 'api_req_mission/return_instruction',
            api: { api_mission: [3, 5, BASE_NOW + 30_000] },
            req: { api_deck_id: '3' },
        });
        await db.notified.put({ deckId: 2, completeAt: deck2CompleteAt, ts: BASE_NOW - MIN });

        await restoreAlarmsOnStartup(db, harness.handlers);

        // 僅第 2 渠應還原，已取消或已通知者不得復活。
        expect([...harness.alarms.map.entries()]).toEqual([[ndockAlarmName(2), dock2CompleteAt]]);
    });

    it('離線期間到期：遠征去重補發、入渠補發一次，過期士氣直接略過不補發', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);

        const mission2At = BASE_NOW + 10 * MIN;
        const mission3At = BASE_NOW + 12 * MIN;
        const dock1At = BASE_NOW + 11 * MIN;
        const condAt = BASE_NOW + 8 * MIN;

        await scheduleMissionAlarm(db, 2, mission2At, harness.handlers);
        await scheduleMissionAlarm(db, 3, mission3At, harness.handlers);
        await scheduleNdockStartAlarm(db, 1, dock1At, harness.handlers);
        await replaceCondAlarms(db, [{ name: '第1艦隊 疲労回復（cond 40→49）', when: condAt }], harness.handlers);

        // 第 2 艦隊離線前已經通知過了。
        await db.notified.put({ deckId: 2, completeAt: mission2At, ts: BASE_NOW + 9 * MIN });

        // 離線跨越全部到期時刻後重啟。
        await harness.alarms.clearAll();
        harness.setNow(BASE_NOW + 20 * MIN);
        await restoreAlarmsOnStartup(db, harness.handlers);

        expect(harness.notifications.map(n => n.message)).toEqual([
            missionAlarmName(3),
            ndockAlarmName(1),
        ]);
        expect((await db.notified.get(3))?.completeAt).toBe(mission3At);

        // 再次還原不可重複補發。
        harness.notifications.length = 0;
        await restoreAlarmsOnStartup(db, harness.handlers);
        expect(harness.notifications).toEqual([]);
    });

    it('onAlarm 競態防護：重排前的舊觸發晚到或已撤銷鬧鐘被忽略，吻合時才發通知並清排程', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);

        const oldWhen = BASE_NOW + 10 * MIN;
        const newWhen = BASE_NOW + 25 * MIN;
        await scheduleNdockStartAlarm(db, 1, oldWhen, harness.handlers);
        await scheduleNdockStartAlarm(db, 1, newWhen, harness.handlers);

        // 舊排程晚到：scheduledTime 與目前 db.meta 不符，應直接忽略、保留新排程。
        await handleAlarmFired(db, { name: ndockAlarmName(1), scheduledTime: oldWhen }, harness.handlers);
        expect(harness.notifications).toEqual([]);
        const rowAfterStale = await db.meta.get(ALARM_SCHEDULE_META_KEY);
        expect(rowAfterStale && 'entries' in rowAfterStale ? rowAfterStale.entries : []).toEqual([
            { name: ndockAlarmName(1), kind: 'ndock', when: newWhen, dockId: 1 },
        ]);

        // 正確時刻到達：正常通知並移除排程。
        await handleAlarmFired(db, { name: ndockAlarmName(1), scheduledTime: newWhen }, harness.handlers);
        expect(harness.notifications.map(n => n.message)).toEqual([ndockAlarmName(1)]);
        const rowAfterMatch = await db.meta.get(ALARM_SCHEDULE_META_KEY);
        expect(rowAfterMatch && 'entries' in rowAfterMatch ? rowAfterMatch.entries : []).toEqual([]);
    });

    it('replacePortAlarms 與 BackgroundIngestionLifecycle 序列化，啟動還原與新封包不以舊覆新', async () => {
        const db = createDb();
        const harness = createHarness(BASE_NOW);
        const order: string[] = [];

        const oldDockWhen = BASE_NOW + 30 * MIN;
        await scheduleNdockStartAlarm(db, 1, oldDockWhen, harness.handlers);

        let releaseRestore!: () => void;
        const lifecycle = new BackgroundIngestionLifecycle({
            db,
            async postProcess(event) {
                order.push(`ingest:${event.path}`);
                const newCompleteAt = BASE_NOW + 60 * MIN;
                await replacePortAlarms(
                    db,
                    { api_deck_port: [{ api_mission: [0, 0, 0, 0] }], api_ndock: [{ api_id: 1, api_state: 1, api_complete_time: newCompleteAt }] },
                    event.id,
                    [],
                    harness.handlers,
                );
            },
            async afterRecovery() {
                order.push('restore:start');
                await new Promise<void>(resolve => { releaseRestore = resolve; });
                await restoreAlarmsOnStartup(db, harness.handlers);
                order.push('restore:done');
            },
        });

        await vi.waitFor(() => expect(order).toEqual(['restore:start']));
        const ingestPromise = lifecycle.ingest({
            ts: BASE_NOW,
            path: 'api_port/port',
            api: {},
            req: {},
            captureId: 'port-concurrent',
            source: 'main',
        });

        // 還原完成前新封包必須等待，不會覆蓋順序。
        expect(order).toEqual(['restore:start']);
        releaseRestore();
        await Promise.all([lifecycle.recoveryPromise, ingestPromise]);

        expect(order).toEqual(['restore:start', 'restore:done', 'ingest:api_port/port']);
        expect(harness.alarms.map.get(ndockAlarmName(1))).toBe(BASE_NOW + 60 * MIN);
    });

    it('乾淨環境只有 alarm-schedule 時，備份還原仍視為乾淨環境', async () => {
        const sourceDb = createDb();
        const bill: SortieBillRow = {
            sortieKey: 40, ts: BASE_NOW, map: '1-1', ships: [], payable: [0, 0, 0, 0], balanceDelta: null, specialDelta: null,
            planesLost: 0, estimated: false, damagedShipIds: [], lostShipIds: [],
        };
        await sourceDb.sortieBills.put(bill);
        const wire = JSON.parse(JSON.stringify(await buildFullEnvelope(sourceDb)));

        const fresh = createDb();
        await fresh.open();
        await fresh.meta.put({
            key: ALARM_SCHEDULE_META_KEY,
            entries: [{ name: ndockAlarmName(1), kind: 'ndock', when: BASE_NOW + 10 * MIN, dockId: 1 }],
            updatedAt: BASE_NOW,
        });
        await restoreBackup(fresh, wire);
        expect(await fresh.sortieBills.toArray()).toEqual([bill]);
    });
});
