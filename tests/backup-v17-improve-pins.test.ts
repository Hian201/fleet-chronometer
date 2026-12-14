// 備份 envelope v17：新增選填頂層欄位 improvePins（工廠改修裝備釘選的 master id 清單，
// 存 localStorage 鍵 kc-improve-pins，面板「今日改修」與情報總括「改修日程／改修試算」共用並透過 storage 事件同步）。
// v16 及更舊檔案照常匯入、不動本機既有釘選，但不得夾帶 improvePins。
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    BACKUP_SCHEMA_VERSION, BackupValidationError, buildFullEnvelope, combineBackupEnvelopes,
    isEmptyBackup, restoreBackup, validateBackupEnvelope,
} from '../utils/backup';
import { KcDb } from '../utils/db';
import {
    IMPROVE_PINS_KEY, loadImprovePins, loadPanelImproveCat, saveImprovePins, savePanelImproveCat,
} from '../utils/improve-pins';

const databases: KcDb[] = [];
let serial = 0;
const TS = 1_726_000_000_000;

function installStorage(): void {
    const map = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => { map.set(k, String(v)); },
            removeItem: (k: string) => { map.delete(k); },
            clear: () => { map.clear(); },
        },
        configurable: true,
    });
}

function createDb(): KcDb {
    const database = new KcDb(`kc-backup-v17-pins-${Date.now()}-${serial++}`);
    databases.push(database);
    return database;
}

function v16Tables(withSnapshot = true) {
    return {
        snapshot: withSnapshot
            ? [{ path: 'api_port/port', ts: TS, api: { api_ship: [{ api_id: 1 }] }, req: {}, eventId: 1 }]
            : [],
        sorties: [],
        expeditions: [],
        factory: [],
        wanted: [],
        shipObtained: [],
        eventPlans: [],
        resources: [],
        resourceMarks: [],
        questObserved: [],
        itemUse: [],
        questSeen: [],
        goals: [],
        materialUse: [],
        sortieBills: [],
        senkaRankings: [],
        senkaMonths: [],
        replays: [],
    };
}

const v16Full = (extra: Record<string, unknown> = {}) => ({
    schemaVersion: 16,
    kind: 'full',
    exportedAt: TS,
    tables: v16Tables(),
    ...extra,
});

const v17Full = (extra: Record<string, unknown> = {}, withSnapshot = true) => ({
    schemaVersion: 17,
    kind: 'full',
    exportedAt: TS,
    tables: v16Tables(withSnapshot),
    ...extra,
});

const rejects = (envelope: unknown) => expect(() => validateBackupEnvelope(envelope)).toThrow(BackupValidationError);

beforeEach(() => { installStorage(); });

afterEach(async () => {
    try { delete (globalThis as { localStorage?: unknown }).localStorage; } catch { /* ignore */ }
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

describe('v17 版本協商與格式驗證', () => {
    it('目前備份版本不低於 17', () => expect(BACKUP_SCHEMA_VERSION).toBeGreaterThanOrEqual(17));

    it('v16 舊檔照常驗證與還原並保留本機釘選；夾帶 improvePins 一律拒絕', async () => {
        saveImprovePins([9, 2]);
        const v16 = v16Full();
        const validated = validateBackupEnvelope(v16);
        expect(validated.improvePins).toBeUndefined();

        rejects(v16Full({ improvePins: [] }));
        rejects(v16Full({ improvePins: [2] }));

        const db = createDb();
        await db.open();
        await restoreBackup(db, v16);
        expect(loadImprovePins()).toEqual([9, 2]);
    });

    it('improvePins 接受 undefined、[] 與保留順序的正安全整數陣列；拒絕無效型別、重複與超限', () => {
        expect(validateBackupEnvelope(v17Full()).improvePins).toBeUndefined();
        expect(validateBackupEnvelope(v17Full({ improvePins: [] })).improvePins).toEqual([]);
        expect(validateBackupEnvelope(v17Full({ improvePins: [9, 2, 124] })).improvePins).toEqual([9, 2, 124]);

        for (const bad of [
            [2, 2],
            [0],
            [-1],
            [1.5],
            [Number.MAX_SAFE_INTEGER + 1],
            ['2'],
            [null],
            'not-array',
            { 0: 2 },
            Array.from({ length: 2001 }, (_, i) => i + 1),
        ]) {
            expect(() => validateBackupEnvelope(v17Full({ improvePins: bad })), JSON.stringify(bad).slice(0, 60))
                .toThrow(BackupValidationError);
        }

        rejects(v17Full({ improvePins: [2], api_token: 'secret' }));
    });
});

describe('v17 匯出、還原往返與防呆契約', () => {
    it('匯出讀取 kc-improve-pins 並保留順序；還原寫回同一鍵且不動面板大類偏好', async () => {
        saveImprovePins([9, 2, 124]);
        savePanelImproveCat('mainGun');

        const source = createDb();
        await source.open();
        await source.snapshot.put({ path: 'api_port/port', ts: TS, api: { api_ship: [{ api_id: 1 }] }, req: {}, eventId: 1 });

        const envelope = await buildFullEnvelope(source);
        expect(envelope.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
        expect(envelope.improvePins).toEqual([9, 2, 124]);

        const wire = JSON.parse(JSON.stringify(envelope));
        saveImprovePins([360]);
        savePanelImproveCat('radar');

        const fresh = createDb();
        await fresh.open();
        await restoreBackup(fresh, wire);
        expect(loadImprovePins()).toEqual([9, 2, 124]);
        expect(localStorage.getItem(IMPROVE_PINS_KEY)).toBe('[9,2,124]');
        expect(loadPanelImproveCat()).toBe('radar');
    });

    it('匯出／還原明確空陣列 [] 會覆寫清空本機既有釘選，並以 setItem 寫回供同源頁面同步', async () => {
        saveImprovePins([]);
        const source = createDb();
        await source.open();
        await source.snapshot.put({ path: 'api_port/port', ts: TS, api: {}, req: {}, eventId: 1 });
        const envelope = await buildFullEnvelope(source);
        expect(envelope.improvePins).toEqual([]);

        saveImprovePins([9, 2]);
        const fresh = createDb();
        await fresh.open();
        await restoreBackup(fresh, JSON.parse(JSON.stringify(envelope)));
        expect(loadImprovePins()).toEqual([]);
        expect(localStorage.getItem(IMPROVE_PINS_KEY)).toBe('[]');
    });

    it('還原被拒絕（目的地已有資料）時不得改動本機 kc-improve-pins', async () => {
        saveImprovePins([9, 2]);
        const database = createDb();
        await database.open();
        await database.snapshot.put({ path: 'api_port/port', ts: TS, api: {}, req: {}, eventId: 1 });

        await expect(restoreBackup(database, v17Full({ improvePins: [124] }))).rejects.toThrow();
        expect(loadImprovePins()).toEqual([9, 2]);
    });

    it('只有 improvePins、資料表全空時仍視為空備份', () => {
        const emptyWithPins = validateBackupEnvelope(v17Full({ improvePins: [9, 2, 124] }, false));
        expect(isEmptyBackup(emptyWithPins.tables, emptyWithPins.questFlow)).toBe(true);
    });

    it('舊版雙檔合併正規化為 v17 full 時 schemaVersion 為 17 且 improvePins 為 undefined', () => {
        const restore = {
            schemaVersion: 5, kind: 'restore', exportedAt: TS, tables: {
                snapshot: [], sorties: [], expeditions: [], factory: [], wanted: [], shipObtained: [],
                eventPlans: [], resources: [], resourceMarks: [],
            },
        };
        const replays = { schemaVersion: 5, kind: 'replays', exportedAt: TS, tables: { replays: [] } };
        const combined = combineBackupEnvelopes([restore, replays]);
        expect(combined.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
        expect(combined.improvePins).toBeUndefined();
    });
});
