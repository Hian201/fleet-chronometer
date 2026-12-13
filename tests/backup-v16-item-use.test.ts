// 備份 envelope v16：full 包新增 itemUse（道具使用／兌換紀錄），
// 並在 questObserved 新增選填欄位 m／sel／bonus（領獎實收與選擇報酬原值）。
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
    BACKUP_SCHEMA_VERSION, BackupValidationError, buildFullEnvelope, combineBackupEnvelopes,
    highestReferencedEventId, isEmptyBackup, restoreBackup, validateBackupEnvelope,
} from '../utils/backup';
import { KcDb, type ItemUseRow, type QuestObservedRow } from '../utils/db';

const TS = Date.UTC(2026, 11, 9, 6, 0);

const ITEM_USES: ItemUseRow[] = [
    {
        eventId: 301,
        ts: TS,
        itemId: 57,
        exchangeType: 2,
        m: [300, 300, 300, 300, 0, 2, 0, 0],
        got: [],
    },
    {
        eventId: 302,
        ts: TS + 60_000,
        itemId: 57,
        m: null,
        got: [[6, 58, 1]],
    },
];

const QUEST_OBS: QuestObservedRow[] = [
    {
        eventId: 303,
        questNo: 249,
        ts: TS + 120_000,
        sel: [1, 3],
        m: [300, 400, 500, 200, 2, 3, 0, 4],
        bonus: [[1, 5, 2], [1, 6, 3], [1, 8, 4]],
    },
    {
        eventId: 304,
        questNo: 201,
        ts: TS + 180_000,
    },
];

function v15Tables() {
    return {
        snapshot: [], sorties: [], expeditions: [], factory: [], wanted: [],
        shipObtained: [], eventPlans: [], resources: [], resourceMarks: [],
        questObserved: [], questSeen: [], goals: [], materialUse: [], sortieBills: [],
        senkaRankings: [], senkaMonths: [], replays: [],
    };
}

const v16Full = (
    itemUse: unknown[] = ITEM_USES,
    questObserved: unknown[] = QUEST_OBS,
) => ({
    schemaVersion: 16,
    kind: 'full',
    exportedAt: TS,
    tables: { ...v15Tables(), itemUse, questObserved },
});

const rejects = (envelope: unknown) => expect(() => validateBackupEnvelope(envelope)).toThrow(BackupValidationError);

const databases: KcDb[] = [];
let dbIndex = 0;

function createDb(): KcDb {
    const database = new KcDb(`backup-v16-item-use-${Date.now()}-${dbIndex++}`);
    databases.push(database);
    return database;
}

afterEach(async () => {
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

describe('v16 版本協商', () => {
    it('備份版本至少為 16', () => expect(BACKUP_SCHEMA_VERSION).toBeGreaterThanOrEqual(16));

    it('v16 full 必須包含 itemUse', () => {
        rejects({ schemaVersion: 16, kind: 'full', exportedAt: TS, tables: v15Tables() });
    });

    it('v15 舊檔照常匯入並維持 itemUse 空白，且不得夾帶 itemUse 或 questObserved 新欄位', async () => {
        const v15 = {
            schemaVersion: 15, kind: 'full', exportedAt: TS,
            tables: { ...v15Tables(), questObserved: [{ eventId: 5, questNo: 201, ts: TS }] },
        };
        const validated = validateBackupEnvelope(v15);
        expect(validated.tables.itemUse).toBeUndefined();
        expect(validated.tables.questObserved).toEqual([{ eventId: 5, questNo: 201, ts: TS }]);

        rejects({ ...v15, tables: { ...v15Tables(), itemUse: [] } });
        rejects({ ...v15, tables: { ...v15Tables(), questObserved: [QUEST_OBS[0]] } });
        rejects({ ...v15, tables: { ...v15Tables(), questObserved: [{ eventId: 5, questNo: 201, ts: TS, sel: [1] }] } });
        rejects({ ...v15, tables: { ...v15Tables(), questObserved: [{ eventId: 5, questNo: 201, ts: TS, bonus: [] }] } });

        const db = createDb();
        await db.open();
        await restoreBackup(db, v15);
        expect(await db.itemUse.count()).toBe(0);
        expect(await db.questObserved.count()).toBe(1);
    });
});

describe('v16 欄位白名單驗證', () => {
    it('itemUse 檢查欄位型別、m 長度、got 元組與重複主鍵，並剝除多餘欄位', () => {
        expect(validateBackupEnvelope(v16Full()).tables.itemUse).toEqual(ITEM_USES);

        rejects(v16Full([ITEM_USES[0], ITEM_USES[0]]));
        rejects(v16Full([{ ...ITEM_USES[0], eventId: 0 }]));
        rejects(v16Full([{ ...ITEM_USES[0], itemId: 0 }]));
        rejects(v16Full([{ ...ITEM_USES[0], exchangeType: 0 }]));
        rejects(v16Full([{ ...ITEM_USES[0], m: [1, 2, 3, 4] }]));
        rejects(v16Full([{ ...ITEM_USES[0], m: [0, 0, 0, 0, -1, 0, 0, 0] }]));
        rejects(v16Full([{ ...ITEM_USES[0], got: [[1, 2]] }]));
        rejects(v16Full([{ ...ITEM_USES[0], got: [[1, -1, 1]] }]));

        const [cleaned] = validateBackupEnvelope(v16Full([{ ...ITEM_USES[0], extra: 'drop' }])).tables.itemUse!;
        expect(cleaned).toEqual(ITEM_USES[0]);
    });

    it('questObserved 檢查 m／sel／bonus 型別並剝除多餘欄位', () => {
        expect(validateBackupEnvelope(v16Full()).tables.questObserved).toEqual(QUEST_OBS);

        rejects(v16Full([], [{ ...QUEST_OBS[0], m: [1, 2, 3, 4] }]));
        rejects(v16Full([], [{ ...QUEST_OBS[0], m: [0, 0, 0, 0, 0, 0, 0, -1] }]));
        rejects(v16Full([], [{ ...QUEST_OBS[0], sel: [] }]));
        rejects(v16Full([], [{ ...QUEST_OBS[0], sel: [0] }]));
        rejects(v16Full([], [{ ...QUEST_OBS[0], bonus: [[1, 2]] }]));

        const [cleaned] = validateBackupEnvelope(v16Full([], [{ ...QUEST_OBS[0], extra: 1 }])).tables.questObserved!;
        expect(cleaned).toEqual(QUEST_OBS[0]);
    });
});

describe('v16 匯出、還原往返與防呆契約', () => {
    it('匯出與還原完整保留 itemUse 與 questObserved 新欄位，並推進 nextEventId', async () => {
        const source = createDb();
        await source.open();
        await source.itemUse.bulkPut(ITEM_USES);
        await source.questObserved.bulkPut(QUEST_OBS);

        const envelope = await buildFullEnvelope(source);
        expect(envelope.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
        const wire = JSON.parse(JSON.stringify(envelope));

        const fresh = createDb();
        await fresh.open();
        await restoreBackup(fresh, wire);
        expect(await fresh.itemUse.orderBy('eventId').toArray()).toEqual(ITEM_USES);
        expect(await fresh.questObserved.orderBy('eventId').toArray()).toEqual(QUEST_OBS);
        const nextId = await fresh.events.add({ ts: TS + 1, path: 'api_port/port', api: {}, req: {} });
        expect(nextId).toBeGreaterThan(304);
    });

    it('目的地已有 itemUse 時拒絕還原；highestReferencedEventId 與 isEmptyBackup 納入 itemUse', async () => {
        const db = createDb();
        await db.open();
        await db.itemUse.put(ITEM_USES[0]);
        await expect(restoreBackup(db, v16Full())).rejects.toThrow();
        expect(await db.itemUse.count()).toBe(1);

        expect(highestReferencedEventId({ itemUse: [ITEM_USES[1]] })).toBe(302);

        const onlyItemUse = validateBackupEnvelope(v16Full([ITEM_USES[0]], []));
        expect(isEmptyBackup(onlyItemUse.tables, onlyItemUse.questFlow)).toBe(false);
    });

    it('舊版雙檔合併正規化為 v16 full 時補空 itemUse', () => {
        const restore = {
            schemaVersion: 5, kind: 'restore', exportedAt: TS, tables: {
                snapshot: [], sorties: [], expeditions: [], factory: [], wanted: [], shipObtained: [],
                eventPlans: [], resources: [], resourceMarks: [],
            },
        };
        const replays = { schemaVersion: 5, kind: 'replays', exportedAt: TS, tables: { replays: [] } };
        const combined = combineBackupEnvelopes([restore, replays]);
        expect(combined.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
        expect(combined.tables.itemUse).toEqual([]);
    });
});

describe('Dexie v19 → v20 升級', () => {
    it('純新增 itemUse 表，既有資料不受影響且不回填既有 raw events', async () => {
        const name = `backup-v16-upgrade-${Date.now()}-${dbIndex++}`;
        const v19 = new Dexie(name);
        v19.version(19).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            sortieBills: 'sortieKey, ts, map',
            senkaRankings: 'key, publishedAt',
            senkaMonths: 'month',
            mapLabels: 'map',
            meta: 'key',
        });
        await v19.open();
        await v19.table('questObserved').put({ eventId: 9, questNo: 201, ts: TS });
        await v19.table('events').add({
            ts: TS,
            path: 'api_req_member/itemuse',
            req: { api_useitem_id: '57' },
            api: { api_material: [0, 0, 0, 0, 0, 0, 0, 4] },
        });
        v19.close();

        const current = new KcDb(name);
        databases.push(current);
        await current.open();
        expect(current.verno).toBe(20);
        expect(await current.itemUse.count()).toBe(0);
        expect(await current.questObserved.toArray()).toEqual([{ eventId: 9, questNo: 201, ts: TS }]);
        expect(await current.events.count()).toBe(1);

        await current.itemUse.bulkPut(ITEM_USES);
        expect(await current.itemUse.where('ts').aboveOrEqual(TS + 60_000).toArray()).toEqual([ITEM_USES[1]]);
    });
});
