// 備份 envelope v18：sorties 多了選填的 dropNew（打撈當下鎮守府有沒有這條艦線）。
// 表組合同 v17；v17 以前的檔案夾帶 dropNew 時拒絕，缺席的舊備份照常匯入。
import { describe, expect, it } from 'vitest';
import type { SortieLogRow } from '../utils/db';
import { BACKUP_SCHEMA_VERSION, BackupValidationError, validateBackupEnvelope } from '../utils/backup';

const TS = 1_726_000_000_000;
const BASE: SortieLogRow = {
    eventId: 10, sortieKey: 1, ts: TS, map: '1-5', node: 4, boss: true, kind: 'battle', rank: 'S',
    seiku: null, enemyIds: [1501], enemyIdsEscort: [], drop: '吹雪', taiha: false, dropMst: 9,
};
const ROWS: SortieLogRow[] = [
    { ...BASE },
    { ...BASE, eventId: 11, dropNew: true },
    { ...BASE, eventId: 12, dropNew: false },
];
const full = (schemaVersion: number, sorties: unknown[]) => ({
    schemaVersion, kind: 'full', exportedAt: TS,
    tables: {
        snapshot: [], sorties, expeditions: [], factory: [], wanted: [],
        shipObtained: [], eventPlans: [], resources: [], resourceMarks: [],
        questObserved: [], questSeen: [], replays: [], goals: [], materialUse: [], sortieBills: [],
        senkaRankings: [], senkaMonths: [], itemUse: [],
    },
});

describe('v18 sorties.dropNew', () => {
    it('v18 接受 true／false／缺席並原樣保留', () => {
        expect(BACKUP_SCHEMA_VERSION).toBeGreaterThanOrEqual(18);
        const sorties = validateBackupEnvelope(full(18, ROWS)).tables.sorties!;
        expect(sorties).toEqual(ROWS);
        expect('dropNew' in sorties[0]).toBe(false);
    });

    it('v17 以前夾帶 dropNew 拒絕；不帶的舊檔照常匯入', () => {
        expect(() => validateBackupEnvelope(full(17, [ROWS[1]]))).toThrow(BackupValidationError);
        expect(validateBackupEnvelope(full(17, [ROWS[0]])).tables.sorties).toEqual([ROWS[0]]);
    });

    it('非布林值拒絕', () => {
        expect(() => validateBackupEnvelope(full(18, [{ ...BASE, dropNew: 1 }]))).toThrow(BackupValidationError);
    });
});
