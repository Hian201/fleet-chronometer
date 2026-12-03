// 節點遭遇預覽的資料來源：map/next 的能動分歧候選與敵編成預告、出擊紀錄列的敵陣形與量表段數，
// 以及這兩個選填欄位的備份往返。
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KcDb, type SortieLogRow } from '../utils/db';
import { BackupValidationError, buildFullEnvelope, restoreBackup, validateBackupEnvelope, BACKUP_SCHEMA_VERSION } from '../utils/backup';
import { EventProjector } from '../utils/event-projector';
import { GameState, sortieNodeOf } from '../utils/state';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8'));

describe('map/start・map/next 的節點欄位', () => {
    it('讀出真封包的 api_e_deck_info，api_kind 保留原始值', () => {
        const node = sortieNodeOf(fixture('base-air-raid-3.json').api);
        expect(node.enemyPreview).toEqual([
            { kind: 2, shipIds: [2367, 2119, 2352] },
            { kind: 2, shipIds: [1555, 1527, 1527] },
        ]);
        expect(node.selectCells).toBeUndefined();
    });

    it('能動分歧候選照封包長度保存，格式不對就不寫', () => {
        expect(sortieNodeOf({ api_no: 5, api_select_route: { api_select_cells: [7, 9, 12] } }).selectCells).toEqual([7, 9, 12]);
        expect(sortieNodeOf({ api_no: 5, api_select_route: { api_select_cells: [] } })).not.toHaveProperty('selectCells');
        expect(sortieNodeOf({ api_no: 5, api_select_route: { api_select_cells: ['7'] } })).not.toHaveProperty('selectCells');
        expect(sortieNodeOf({ api_no: 5, api_e_deck_info: [{ api_kind: 2, api_ship_ids: [] }] })).not.toHaveProperty('enemyPreview');
    });

    it('駛入下一點時清掉前一戰的 battleInfo', () => {
        const state = new GameState();
        state.applyEvent('api_req_map/start', { api_maparea_id: 1, api_mapinfo_no: 1, api_no: 1, api_color_no: 4 }, { api_deck_id: '1' });
        state.battleInfo = { formation: [1, 1, 1] } as unknown as NonNullable<GameState['battleInfo']>;
        state.applyEvent('api_req_map/next', { api_no: 2, api_color_no: 4, api_next: 1 }, {});
        expect(state.battleInfo).toBeNull();
        expect(state.sortieInfo?.nodes.map(n => n.id)).toEqual([1, 2]);
    });
});

describe('出擊紀錄列的敵陣形與量表段數', () => {
    const mockTables = () => {
        const table = () => ({ put: vi.fn(async () => undefined), get: vi.fn(async () => undefined), update: vi.fn(async () => 1) });
        return {
            sorties: table(), factory: table(), replays: table(), expeditions: table(), materialUse: table(),
            sortieBills: table(), shipObtained: table(), resources: table(), meta: table(),
        } as any;
    };
    const battleRow = (id: number, path: string, api: unknown, req: Record<string, string> = {}) =>
        ({ id, ts: 1_726_000_000_000 + id, path, api, req }) as any;

    it('活動海域的道中列也寫 gaugeNum，敵陣形取 api_formation[1]', async () => {
        const tables = mockTables();
        const state = new GameState();
        const projector = new EventProjector({ state, tables });
        await projector.project(battleRow(1, 'api_req_map/start', {
            api_maparea_id: 62, api_mapinfo_no: 3, api_no: 2, api_color_no: 4,
            api_eventmap: { api_now_maphp: 3000, api_max_maphp: 4000, api_gauge_type: 2, api_gauge_num: 2, api_selected_rank: 1 },
        }, { api_deck_id: '1' }));
        state.battleInfo = { ...({} as NonNullable<GameState['battleInfo']>), formation: [1, 4, 2], planes: { playerFighter: { count: 0 } }, enemyIds: [1501], enemyIdsEscort: [], rank: 'S', drop: null, isTaiha: false } as any;
        await projector.project(battleRow(2, 'api_req_sortie/battleresult', { api_win_rank: 'S' }));
        const saved = tables.sorties.put.mock.calls.at(-1)![0] as SortieLogRow;
        expect(saved.enemyFormation).toBe(4);
        expect(saved.gaugeNum).toBe(2);
        expect(saved).not.toHaveProperty('gaugeAtStart');
    });

    it('一般海域不寫 gaugeNum；陣形不明時不寫 enemyFormation', async () => {
        const tables = mockTables();
        const state = new GameState();
        const projector = new EventProjector({ state, tables });
        await projector.project(battleRow(1, 'api_req_map/start', { api_maparea_id: 1, api_mapinfo_no: 1, api_no: 1, api_color_no: 4 }, { api_deck_id: '1' }));
        state.battleInfo = { formation: [1, 0, 1], planes: { playerFighter: { count: 0 } }, enemyIds: [1501], enemyIdsEscort: [], rank: 'S', drop: null, isTaiha: false } as any;
        await projector.project(battleRow(2, 'api_req_sortie/battleresult', { api_win_rank: 'S' }));
        const saved = tables.sorties.put.mock.calls.at(-1)![0] as SortieLogRow;
        expect(saved).not.toHaveProperty('enemyFormation');
        expect(saved).not.toHaveProperty('gaugeNum');
    });
});

describe('enemyFormation／gaugeNum 的備份往返', () => {
    let dbIndex = 0;
    let database: KcDb;
    beforeEach(async () => {
        database = new KcDb(`node-encounter-fields-${dbIndex++}`);
        await database.open();
    });
    const base: SortieLogRow = {
        eventId: 10, sortieKey: 1, ts: 1_726_000_000_000, map: '62-3', node: 13, boss: false, kind: 'battle',
        rank: 'S', seiku: null, enemyIds: [1501], enemyIdsEscort: [], drop: null, taiha: false,
    };

    it('兩欄有值時原樣往返，舊列缺席維持缺席', async () => {
        const rows: SortieLogRow[] = [base, { ...base, eventId: 11, enemyFormation: 4, gaugeNum: 2 }];
        await database.sorties.bulkPut(rows);
        const envelope = await buildFullEnvelope(database);
        const fresh = new KcDb(`node-encounter-fields-fresh-${dbIndex++}`);
        await fresh.open();
        await restoreBackup(fresh, JSON.parse(JSON.stringify(envelope)));
        const restored = await fresh.sorties.orderBy('eventId').toArray();
        expect(restored).toEqual(rows);
        expect('enemyFormation' in restored[0]).toBe(false);
        fresh.close();
    });

    it('型別不符整份拒絕', () => {
        for (const patch of [{ enemyFormation: 0 }, { enemyFormation: '4' }, { gaugeNum: 0 }, { gaugeNum: 1.5 }]) {
            const envelope = {
                schemaVersion: BACKUP_SCHEMA_VERSION, kind: 'full', exportedAt: base.ts,
                tables: {
                    snapshot: [], sorties: [{ ...base, ...patch }], expeditions: [], factory: [], wanted: [],
                    shipObtained: [], eventPlans: [], resources: [], resourceMarks: [],
                    questObserved: [], questSeen: [], replays: [], goals: [], materialUse: [], sortieBills: [],
                },
            };
            expect(() => validateBackupEnvelope(envelope), JSON.stringify(patch)).toThrow(BackupValidationError);
        }
    });
});
