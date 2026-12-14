import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KcDb, type SortieLogRow } from '../utils/db';
import {
    EventProjector,
    projectEventAndAdvance,
    type EventProjectorTables,
    type ProjectableEvent,
} from '../utils/event-projector';
import { GameState } from '../utils/state';

const databases: KcDb[] = [];
let serial = 0;

function fixture<T = any>(name: string): T {
    return JSON.parse(readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8')) as T;
}

function createDb() {
    const database = new KcDb(`kc-event-projector-test-${Date.now()}-${serial++}`);
    databases.push(database);
    return database;
}

function row(id: number, path: string, api: any, req?: Record<string, string>): ProjectableEvent {
    return { id, ts: 1_726_000_000_000 + id, path, api, req };
}

function portApi() {
    return {
        api_ship: [{
            api_id: 101, api_ship_id: 500, api_lv: 99,
            api_nowhp: 69, api_maxhp: 93, api_cond: 49,
            api_slot: [201, -1], api_slot_ex: -1, api_kyouka: [1, 2, 3, 4, 5],
            api_fuel: 100, api_bull: 100,
        }],
        api_deck_port: [{ api_ship: [101, -1, -1, -1, -1, -1], api_mission: [0, 0, 0, 0] }],
        api_ndock: [],
        api_material: new Array(8).fill(400_000).map(api_value => ({ api_value })),
        api_basic: { api_max_chara: 500, api_max_slotitem: 2_000, api_nickname: 'fixture', api_level: 120 },
        api_count_kdock: 4,
        api_combined_flag: 0,
    };
}

function mapInfo(id: number, cleared: boolean) {
    return {
        api_map_info: [{
            api_id: id,
            api_cleared: cleared ? 1 : 0,
            api_gauge_type: 1,
            api_defeat_count: cleared ? 6 : 4,
            api_required_defeat_count: 6,
        }],
    };
}

function fullEventStream(): ProjectableEvent[] {
    const battle = fixture('6-5-ec_battle.json');
    const result = fixture('6-5-ec_result.json');
    const improve = fixture<{ req: Record<string, string>; api: any }>('remodel_1.json');
    const builds = fixture<{ api_data: any[] }>('build_1.json').api_data;
    return [
        row(1, 'api_get_member/require_info', {
            api_slot_item: [{ api_id: 201, api_slotitem_id: 301, api_level: 6, api_alv: 7 }],
        }),
        row(2, 'api_port/port', portApi()),
        row(2.2, 'api_get_member/mapinfo', mapInfo(65, false)),
        row(3, 'api_req_map/start', { api_maparea_id: 6, api_mapinfo_no: 5, api_no: 42, api_color_no: 5 }, { api_deck_id: '1' }),
        row(4, 'api_req_combined_battle/ec_battle', battle),
        row(5, 'api_req_battle_midnight/battle', { ...battle, marker: 'night' }),
        row(6, 'api_req_combined_battle/battleresult', result),
        row(10, 'api_req_kousyou/createitem', fixture('kousyou_2.json')),
        row(11, 'api_req_kousyou/remodel_slot', improve.api, improve.req),
        row(12, 'api_get_member/kdock', builds),
        row(13, 'api_req_kousyou/createship_speedchange', {}, { api_kdock_id: '1' }),
        row(20, 'api_req_mission/start', { api_complatetime: 1_726_000_600_000 }, { api_deck_id: '1', api_mission_id: '5' }),
        row(21, 'api_req_mission/result', {
            api_quest_name: 'fixture expedition',
            api_clear_result: 2,
            api_get_material: [100, 200, 300, 400],
            api_get_item1: { api_useitem_id: 1, api_useitem_count: 2 },
        }, { api_deck_id: '1' }),
        row(31, 'api_get_member/mapinfo', mapInfo(65, true)),
    ];
}

async function projectAll(projector: EventProjector, events = fullEventStream()) {
    for (const event of events) await projector.project(event);
}

function mockBattleInfo(): NonNullable<GameState['battleInfo']> {
    return {
        resultFleets: null,
        rank: 'S',
        mvp: [1, 0],
        isTaiha: false,
        flagshipTaiha: false,
        flagshipDamecon: 0,
        enemyIds: [1501],
        enemyIdsEscort: [],
        enemyDetail: { main: [], escort: [] },
        formation: [1, 1, 1],
        seiku: 1,
        touchPlane: [-1, -1],
        planes: {
            playerFighter: { count: 1, lost: 0 },
            playerBomber: { count: 0, lost: 0 },
            enemyFighter: { count: 1, lost: 1 },
            enemyBomber: { count: 0, lost: 0 },
        },
        drop: null,
        dropIsNew: false,
        supportFlag: 0,
        aaci: 0,
        aaciDetails: [],
        midnightFlag: false,
        friendlyFleetIds: null,
        lbas: null,
        support: null,
        hasResult: false,
    };
}

function mockTables(rows: SortieLogRow[] = []): EventProjectorTables & {
    sorties: EventProjectorTables['sorties'] & { get: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    factory: { put: ReturnType<typeof vi.fn> };
    replays: EventProjectorTables['replays'] & { get: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> };
    expeditions: { put: ReturnType<typeof vi.fn> };
    materialUse: { put: ReturnType<typeof vi.fn> };
    sortieBills: { put: ReturnType<typeof vi.fn> };
} {
    const sorties: SortieLogRow[] = [...rows];
    return {
        sorties: {
            get: vi.fn().mockResolvedValue(undefined),
            put: vi.fn().mockResolvedValue(undefined),
            update: vi.fn().mockResolvedValue(1),
            where: vi.fn((index: 'sortieKey' | 'ts') => ({
                equals: (value: number) => ({
                    toArray: async () => sorties.filter(sortie => sortie[index] === value),
                }),
                aboveOrEqual: (value: number) => ({
                    filter: (predicate: (sortie: SortieLogRow) => boolean) => ({
                        toArray: async () => sorties.filter(sortie => sortie[index] >= value).filter(predicate),
                    }),
                }),
            })) as EventProjectorTables['sorties']['where'],
        },
        factory: { put: vi.fn().mockResolvedValue(undefined) },
        replays: { get: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) },
        expeditions: { put: vi.fn().mockResolvedValue(undefined) },
        materialUse: { put: vi.fn().mockResolvedValue(undefined) },
        sortieBills: { put: vi.fn().mockResolvedValue(undefined) },
    };
}

afterEach(async () => {
    for (const database of databases.splice(0)) {
        database.close();
        await Dexie.delete(database.name);
    }
});

describe('EventProjector persist 模式', () => {
    it('map/next 補回目前血條目標 Boss 節點並保存到 replay 上下文', async () => {
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: mockTables() });
        await projector.project(row(1, 'api_req_map/start', {
            api_maparea_id: 62, api_mapinfo_no: 2, api_no: 1, api_color_no: 4,
        }, { api_deck_id: '1' }));
        expect(projector.state.sortieInfo?.bossCellNo).toBeUndefined();
        expect(projector.currentReplay?.bossCellNo).toBeUndefined();

        await projector.project(row(2, 'api_req_map/next', {
            api_maparea_id: 62, api_mapinfo_no: 2, api_no: 55,
            api_color_no: 5, api_event_id: 5, api_event_kind: 5,
            api_bosscell_no: 32,
        }));

        expect(projector.state.sortieInfo?.bossCellNo).toBe(32);
        expect(projector.currentReplay?.bossCellNo).toBe(32);
    });

    it('維持 sorties、factory、expeditions 與 replay 的既有主鍵、row shape 與累積順序', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: database });

        await projectAll(projector);

        expect(await database.sorties.toArray()).toEqual([
            expect.objectContaining({
                eventId: 6, sortieKey: 3, map: '6-5', node: 42,
                boss: true, kind: 'battle', rank: 'S', dropMst: 124, cleared: true,
            }),
        ]);

        const factory = (await database.factory.toArray()).sort((left, right) => left.eventId - right.eventId);
        expect(factory.map(item => item.eventId)).toEqual([10, 11, 12, 12.002, 13]);
        expect(factory).toEqual([
            expect.objectContaining({ kind: 'develop', results: [{ mst: -1 }, { mst: 1 }, { mst: 37 }], secretary: 500, hqLv: 120 }),
            expect.objectContaining({ kind: 'improve', gearMst: 36, success: true, certain: false, secretary: 500, hqLv: 120 }),
            expect.objectContaining({ kind: 'build', kdockId: 1, shipMst: 56, used: [30, 30, 30, 30, 0, 0, 1, 0], secretary: 500, hqLv: 120 }),
            expect.objectContaining({ kind: 'build', kdockId: 2, shipMst: 86, used: [1500, 1500, 2000, 1000, 0, 0, 1, 0], secretary: 500, hqLv: 120 }),
            expect.objectContaining({ kind: 'speedup', kdockId: 1, shipMst: 56, used: [0, 0, 0, 0, 1, 0, 0, 0], secretary: 500, hqLv: 120 }),
        ]);

        expect(await database.expeditions.toArray()).toEqual([{
            eventId: 21,
            ts: 1_726_000_000_021,
            deckId: 1,
            missionId: 5,
            name: 'fixture expedition',
            result: 2,
            resources: [100, 200, 300, 400],
            items: [{ id: 1, count: 2 }],
            flagItems: true,
            fleet: [{ name: '?', level: 99 }],
        }]);

        const replay = await database.replays.get(3);
        expect(replay).toMatchObject({
            sortieKey: 3,
            world: 6,
            mapnum: 5,
            fleetnum: 1,
            combined: 0,
            nickname: 'fixture',
            hqLv: 120,
        });
        expect(replay?.fleet1).toEqual([expect.objectContaining({
            mst_id: 500,
            lv: 99,
            equip: [301, -1],
            stars: [6, 0],
            ace: [7, 0],
            exequip: -1,
        })]);
        expect(replay?.battles).toHaveLength(1);
        expect(replay?.battles[0]).toMatchObject({ node: 42, rank: 'S' });
        expect(replay?.battles[0].data).toBeTruthy();
        expect(replay?.battles[0].yasen).toMatchObject({ marker: 'night' });
    });

    it('createship_speedchange 找不到目標建造渠或為空渠時不沿用上一筆 lastSpeedup', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: database });
        const builds = fixture<{ api_data: any[] }>('build_1.json').api_data;
        await projector.project(row(1, 'api_get_member/kdock', builds));
        await projector.project(row(2, 'api_req_kousyou/createship_speedchange', {}, { api_kdock_id: '1' }));
        // dock 3 在 build_1.json 為 api_state -1、api_created_ship_id 0；不應重覆寫入上一筆 dock 1 的 speedup
        await projector.project(row(3, 'api_req_kousyou/createship_speedchange', {}, { api_kdock_id: '3' }));

        const speedups = (await database.factory.toArray()).filter(item => item.kind === 'speedup');
        expect(speedups).toHaveLength(1);
        expect(speedups[0]).toMatchObject({ eventId: 2, kdockId: 1, shipMst: 56 });
    });

    it('不記錄的海域不寫 sorties／replays，也不標舊紀錄斬殺，但任務計數與其他表不變', async () => {
        const questlist = row(2.5, 'api_get_member/questlist', {
            api_list: [{ api_no: 201, api_state: 2, api_title: '敵艦隊を撃破せよ！', api_detail: '艦隊を出撃させ、敵艦隊を捕捉、これを撃滅せよ！' }],
        }, {});
        const events = fullEventStream();
        events.splice(2, 0, questlist);

        const logged = createDb();
        const loggedState = new GameState();
        await projectAll(new EventProjector({ state: loggedState, tables: logged }), events);

        const skipped = createDb();
        const skippedState = new GameState();
        const projector = new EventProjector({ state: skippedState, tables: skipped, skipSortieMap: map => map === '6-5' });
        await projectAll(projector, events);

        expect(await skipped.sorties.count()).toBe(0);
        expect(await skipped.replays.count()).toBe(0);
        expect(await skipped.factory.count()).toBe(await logged.factory.count());
        expect(await skipped.expeditions.count()).toBe(1);
        expect(projector.currentReplay).toBeNull();

        const progress = (state: GameState) => state.quests_().map(q => ({ no: q.no, progress: q.progress }));
        expect(progress(loggedState)).toEqual([{ no: 201, progress: { count: 1, target: 1 } }]);
        expect(progress(skippedState)).toEqual(progress(loggedState));
        expect(skippedState.questTrackingDetail(201)).toEqual(loggedState.questTrackingDetail(201));
    });

    it('不記錄的海域開了「仍統計道具掉落」：結算寫 catchOnly 列，不存重播與出擊帳單', async () => {
        const logged = createDb();
        await projectAll(new EventProjector({ state: new GameState(), tables: logged }), fullEventStream());
        const [normal] = await logged.sorties.toArray();

        const database = createDb();
        const projector = new EventProjector({
            state: new GameState(), tables: database,
            skipSortieMap: map => map === '6-5', recordExcludedCatch: () => true,
        });
        await projectAll(projector, fullEventStream());

        // 斬殺旗標不標到不記錄的海域（見 detectClear），其餘欄位與一般列相同。
        const { cleared: _cleared, clearedBy: _clearedBy, ...expected } = normal;
        const rows = await database.sorties.toArray();
        expect(rows).toEqual([{ ...expected, catchOnly: true }]);
        expect(await database.replays.count()).toBe(0);
        expect(await database.sortieBills.count()).toBe(0);
    });

    it('一般海域不受「仍統計道具掉落」影響，不帶 catchOnly', async () => {
        const database = createDb();
        await projectAll(new EventProjector({
            state: new GameState(), tables: database, recordExcludedCatch: () => true,
        }), fullEventStream());
        const rows = await database.sorties.toArray();
        expect(rows).toHaveLength(1);
        expect(rows[0]).not.toHaveProperty('catchOnly');
        expect(await database.replays.count()).toBe(1);
    });

    it('「仍統計道具掉落」也在 map/start 定案', async () => {
        const database = createDb();
        let catchOn = false;
        const projector = new EventProjector({
            state: new GameState(), tables: database,
            skipSortieMap: () => true, recordExcludedCatch: () => catchOn,
        });
        for (const event of fullEventStream()) {
            await projector.project(event);
            if (event.path === 'api_req_map/start') catchOn = true;
        }
        expect(await database.sorties.count()).toBe(0);
    });

    it('不記錄的判斷在 map/start 定案，出擊途中改設定不會只記半場', async () => {
        const database = createDb();
        let skip = false;
        const projector = new EventProjector({ state: new GameState(), tables: database, skipSortieMap: () => skip });
        const events = fullEventStream();
        for (const event of events) {
            await projector.project(event);
            if (event.path === 'api_req_map/start') skip = true;
        }
        expect(await database.sorties.count()).toBe(1);
        expect(await database.replays.count()).toBe(1);
    });

    it('遠征回航道具依 api_useitem_flag 判種類：1–3 存成 useitem id 1–3，4 以上看 api_useitem_id', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: database });
        const result = (id: number, flags: number[] | undefined, item1: any, item2?: any) => row(id, 'api_req_mission/result', {
            api_quest_name: 'fixture expedition', api_clear_result: 1, api_get_material: [0, 0, 0, 0],
            ...(flags ? { api_useitem_flag: flags } : {}), api_get_item1: item1, ...(item2 ? { api_get_item2: item2 } : {}),
        }, { api_deck_id: '2' });

        await projector.project(result(1, [1, 3],
            { api_useitem_id: -1, api_useitem_name: null, api_useitem_count: 2 },
            { api_useitem_id: -1, api_useitem_name: null, api_useitem_count: 1 }));
        await projector.project(result(2, [2, 4],
            { api_useitem_id: -1, api_useitem_count: 1 },
            { api_useitem_id: 4, api_useitem_count: 3 }));
        await projector.project(result(3, [4, 0], { api_useitem_id: 10, api_useitem_count: 1 }));
        // flag 缺席的舊封包維持原本「只收 api_useitem_id > 0」的行為
        await projector.project(result(4, undefined, { api_useitem_id: -1, api_useitem_count: 1 }));

        const items = (await database.expeditions.orderBy('eventId').toArray()).map(r => r.items);
        expect(items).toEqual([
            [{ id: 1, count: 2 }, { id: 3, count: 1 }],
            [{ id: 2, count: 1 }, { id: 4, count: 3 }],
            [{ id: 10, count: 1 }],
            [],
        ]);
    });

    it('月常與交戰型遠征的艦隊快照帶裝備（含補強增設），一般遠征只記艦', async () => {
        const database = createDb();
        const state = new GameState();
        const mission = (api_id: number, api_reset_type: number, api_damage_type: number) => ({
            api_id, api_disp_no: String(api_id), api_maparea_id: 1, api_name: `m${api_id}`, api_reset_type, api_damage_type,
            api_time: 60, api_deck_num: 2, api_win_item1: [0, 0], api_win_item2: [0, 0], api_use_fuel: 0.5, api_use_bull: 0.5,
        });
        state.applyEvent('api_start2/getData', { api_mst_ship: [], api_mst_slotitem: [], api_mst_mission: [mission(5, 0, 0), mission(42, 1, 0), mission(141, 1, 2), mission(110, 0, 1)] });
        const projector = new EventProjector({ state, mode: 'persist', tables: database });
        await projector.project(row(1, 'api_get_member/require_info', {
            api_slot_item: [{ api_id: 201, api_slotitem_id: 301, api_level: 6, api_alv: 0 }, { api_id: 202, api_slotitem_id: 302, api_level: 0, api_alv: 0 }],
        }));
        await projector.project(row(2, 'api_port/port', { ...portApi(), api_ship: [{ ...portApi().api_ship[0], api_slot: [201, -1], api_slot_ex: 202 }] }));
        const startAndResult = async (id: number, missionId: number) => {
            await projector.project(row(id, 'api_req_mission/start', {}, { api_deck_id: '1', api_mission_id: String(missionId) }));
            await projector.project(row(id + 1, 'api_req_mission/result', { api_quest_name: 'x', api_clear_result: 1, api_get_material: [0, 0, 0, 0] }, { api_deck_id: '1' }));
        };
        await startAndResult(10, 5);
        await startAndResult(20, 42);
        await startAndResult(30, 141);
        await startAndResult(40, 110);   // 交戰型但不是月常（假想）：只看 damageType 也要帶裝備
        const fleets = (await database.expeditions.orderBy('eventId').toArray()).map(r => r.fleet?.[0]);
        expect(fleets[0]).toEqual({ name: expect.any(String), level: 99 });
        const withGear = { name: expect.any(String), level: 99, gears: [{ mst: 301, level: 6 }], ex: { mst: 302, level: 0 } };
        expect(fleets.slice(1)).toEqual([withGear, withGear, withGear]);
    });

    it('入渠用桶與艦娘改造寫入 materialUse；查不到改造前形態就不寫', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: database });
        await projector.project(row(1, 'api_port/port', portApi()));
        await projector.project(row(2, 'api_req_nyukyo/start', {}, { api_ship_id: '101', api_ndock_id: '1', api_highspeed: '1' }));
        await projector.project(row(3, 'api_req_nyukyo/start', {}, { api_ship_id: '101', api_ndock_id: '1', api_highspeed: '0' }));
        await projector.project(row(4, 'api_req_nyukyo/speedchange', {}, { api_ndock_id: '1' }));
        await projector.project(row(5, 'api_req_kaisou/remodeling', {}, { api_id: '101' }));
        await projector.project(row(6, 'api_req_kaisou/remodeling', {}, { api_id: '999' }));

        expect(await database.materialUse.orderBy('eventId').toArray()).toEqual([
            { eventId: 2, ts: 1_726_000_000_002, kind: 'bucket', via: 'start', shipId: 101 },
            { eventId: 4, ts: 1_726_000_000_004, kind: 'bucket', via: 'speedchange' },
            { eventId: 5, ts: 1_726_000_000_005, kind: 'remodel', shipId: 101, fromMst: 500 },
        ]);
    });

    it('api_get_material 非陣列（實機觀測過）時不拋錯，resources 退回空陣列', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables: database });

        await expect(projector.project(row(1, 'api_req_mission/result', {
            api_quest_name: 'fixture expedition',
            api_clear_result: 0,
            api_get_material: 0,
        }, { api_deck_id: '1' }))).resolves.not.toThrow();

        expect(await database.expeditions.toArray()).toEqual([
            expect.objectContaining({ eventId: 1, result: 0, resources: [] }),
        ]);
    });

    it('同一事件流以新的 projector 重播兩次時，四張表都以 put 保持 row count 不增加', async () => {
        const database = createDb();
        await projectAll(new EventProjector({ state: new GameState(), tables: database }));
        const firstCounts = await Promise.all([
            database.sorties.count(),
            database.factory.count(),
            database.replays.count(),
            database.expeditions.count(),
        ]);

        await projectAll(new EventProjector({ state: new GameState(), tables: database }));

        expect(firstCounts).toEqual([1, 5, 1, 1]);
        expect(await Promise.all([
            database.sorties.count(),
            database.factory.count(),
            database.replays.count(),
            database.expeditions.count(),
        ])).toEqual(firstCounts);
    });

    it('兩個 projector 同時投影同一事件流時，四張表的內容與單一 projector 相同', async () => {
        const dump = async (database: KcDb) => ({
            sorties: await database.sorties.toArray(),
            factory: await database.factory.toArray(),
            replays: await database.replays.toArray(),
            expeditions: await database.expeditions.toArray(),
        });
        const single = createDb();
        await projectAll(new EventProjector({ state: new GameState(), tables: single }));

        // 面板彈窗與另一個面板頁同時開著時，兩邊各有自己的 GameState 與 projector。
        const shared = createDb();
        const first = new EventProjector({ state: new GameState(), tables: shared });
        const second = new EventProjector({ state: new GameState(), tables: shared });
        for (const event of fullEventStream()) {
            await Promise.all([first.project(event), second.project(event)]);
        }

        expect(await dump(shared)).toEqual(await dump(single));
    });

    it('battle-result 只從已驗證的 api_get_ship.api_ship_id 保存有效 dropMst', async () => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 6, mapNo: 5, nodes: [{ id: 42, color: 5 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_combined_battle/battleresult', fixture('6-5-ec_result.json')));

        expect(tables.sorties.put).toHaveBeenCalledWith(expect.objectContaining({
            eventId: 1,
            dropMst: 124,
            // 空名冊：結算當下鎮守府沒有這條艦線，照抄 reducer 的 dropIsNew。
            dropNew: true,
        }));
    });

    it('節點類型（api_event_id／api_event_kind）從 map/start|next 一路存到 sorties', async () => {
        const tables = mockTables();
        const state = new GameState();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_map/start', {
            api_maparea_id: 6, api_mapinfo_no: 5, api_no: 3, api_color_no: 4,
            api_event_id: 4, api_event_kind: 6,
        }, { api_deck_id: '1' }));
        state.battleInfo = mockBattleInfo();
        await projector.project(row(2, 'api_req_sortie/battleresult', { api_win_rank: 'S' }));

        expect(tables.sorties.put).toHaveBeenCalledWith(expect.objectContaining({
            node: 3, nodeEventId: 4, nodeEventKind: 6,
        }));
    });

    it('battle-result 一併保存提督經驗值／MVP／敵艦隊名（真封包 6-5-ec_result）', async () => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 6, mapNo: 5, nodes: [{ id: 42, color: 5 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_combined_battle/battleresult', fixture('6-5-ec_result.json')));

        expect(tables.sorties.put).toHaveBeenCalledWith(expect.objectContaining({
            getExp: 3520,
            mvp: 4,                       // 1-based，與 analyzeBattle 的傷害推算在同一場封包上一致
            enemyName: '任務部隊 主力群',
        }));
        // api_mvp_combined 為 null（非自軍連合）→ 不寫入該欄位，不補 0
        expect(tables.sorties.put.mock.calls[0][0]).not.toHaveProperty('mvpEscort');
    });

    it.each([
        ['missing api_get_exp', { api_win_rank: 'S' }],
        ['zero exp', { api_win_rank: 'S', api_get_exp: 0 }],
        ['string mvp', { api_win_rank: 'S', api_mvp: '4' }],
        ['empty enemy name', { api_win_rank: 'S', api_enemy_info: { api_deck_name: '' } }],
    ])('battle-result 的追加欄位 %s 時不保存猜測值', async (_label, api) => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 6, mapNo: 5, nodes: [{ id: 42, color: 5 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_sortie/battleresult', api));

        const saved = tables.sorties.put.mock.calls[0][0];
        expect(saved).not.toHaveProperty('getExp');
        expect(saved).not.toHaveProperty('mvp');
        expect(saved).not.toHaveProperty('enemyName');
    });

    it.each([
        ['missing api_get_ship', { api_win_rank: 'S' }],
        ['missing api_ship_id', { api_win_rank: 'S', api_get_ship: { api_ship_name: '同名顯示' } }],
        ['zero', { api_win_rank: 'S', api_get_ship: { api_ship_id: 0, api_ship_name: '同名顯示' } }],
        ['negative', { api_win_rank: 'S', api_get_ship: { api_ship_id: -1, api_ship_name: '同名顯示' } }],
        ['fraction', { api_win_rank: 'S', api_get_ship: { api_ship_id: 12.5, api_ship_name: '同名顯示' } }],
        ['numeric string', { api_win_rank: 'S', api_get_ship: { api_ship_id: '124', api_ship_name: '同名顯示' } }],
    ])('battle-result 的 drop master ID %s 時不保存或由船名猜測', async (_label, api) => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 6, mapNo: 5, nodes: [{ id: 42, color: 5 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_sortie/battleresult', api));

        const saved = tables.sorties.put.mock.calls[0][0] as SortieLogRow;
        expect(saved).not.toHaveProperty('dropMst');
    });

    it.each([
        ['秋刀魚', 'api_req_sortie/battleresult', { api_win_rank: 'S', api_get_useitem: { api_useitem_id: 68, api_useitem_name: '秋刀魚' } }, [68]],
        ['其他道具', 'api_req_sortie/battleresult', { api_win_rank: 'A', api_get_useitem: { api_useitem_id: 93 } }, [93]],
        ['聯合艦隊結算', 'api_req_combined_battle/battleresult', { api_win_rank: 'S', api_get_useitem: { api_useitem_id: 68 } }, [68]],
        ['沒有道具欄位', 'api_req_sortie/battleresult', { api_win_rank: 'S' }, []],
        ['只有海域獎勵欄位', 'api_req_sortie/battleresult', { api_win_rank: 'S', api_get_exmap_useitem_id: 57 }, []],
        ['真封包（無道具）', 'api_req_combined_battle/battleresult', fixture('6-5-ec_result.json'), []],
    ])('battle-result 道具掉落：%s', async (_label, path, api, expected) => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 1, mapNo: 5, nodes: [{ id: 10, color: 4 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, path, api));

        expect(state.battleInfo?.useItemDrops).toEqual(expected);
        expect((tables.sorties.put.mock.calls[0][0] as SortieLogRow).useItemDrops).toEqual(expected);
    });

    it.each([
        ['null', { api_win_rank: 'S', api_get_useitem: null }],
        ['缺 id', { api_win_rank: 'S', api_get_useitem: {} }],
        ['zero', { api_win_rank: 'S', api_get_useitem: { api_useitem_id: 0 } }],
        ['numeric string', { api_win_rank: 'S', api_get_useitem: { api_useitem_id: '68' } }],
    ])('battle-result 道具欄位格式無法識別（%s）時記為不可考，不偽裝成沒有掉落', async (_label, api) => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 1, mapNo: 5, nodes: [{ id: 10, color: 4 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_sortie/battleresult', api));

        expect(state.battleInfo?.useItemDrops).toBeUndefined();
        expect(tables.sorties.put.mock.calls[0][0]).not.toHaveProperty('useItemDrops');
    });

    it('沒有戰鬥狀態時不寫出擊紀錄，也不憑結算單獨記道具掉落', async () => {
        const tables = mockTables();
        const state = new GameState();
        state.sortieInfo = { mapArea: 1, mapNo: 5, nodes: [{ id: 10, color: 4 }] };
        const projector = new EventProjector({ state, tables });

        await projector.project(row(1, 'api_req_sortie/battleresult', { api_win_rank: 'S', api_get_useitem: { api_useitem_id: 68 } }));

        expect(tables.sorties.put).not.toHaveBeenCalled();
    });
});

describe('EventProjector 出擊 replay 不含演習', () => {
    function practiceNight(marker: string) {
        return {
            api_deck_id: 1,
            api_formation: [1, 1, 1],
            api_f_nowhps: [2, 1, 16, 2, 7, 15],
            api_f_maxhps: [27, 107, 60, 19, 17, 17],
            api_ship_ke: [364, 733, 713, 397, 698, 488],
            api_e_effect_list: [[0], [0], [0], [0], [0], [0]],
            api_touch_plane: [-1, -1],
            api_flare_pos: [-1, -1],
            api_hougeki: { marker },
        };
    }

    it('回港後的演習夜戰不追加 node 0，也不覆寫已存的出擊 replay', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        const battle = fixture('6-5-ec_battle.json');
        const result = fixture('6-5-ec_result.json');

        await projector.project(row(1, 'api_get_member/require_info', {
            api_slot_item: [{ api_id: 201, api_slotitem_id: 301, api_level: 6, api_alv: 7 }],
        }));
        await projector.project(row(2, 'api_port/port', portApi()));
        await projector.project(row(3, 'api_req_map/start', {
            api_maparea_id: 6, api_mapinfo_no: 5, api_no: 42, api_color_no: 5,
        }, { api_deck_id: '1' }));
        await projector.project(row(4, 'api_req_combined_battle/ec_battle', battle));
        await projector.project(row(5, 'api_req_battle_midnight/battle', { ...battle, marker: 'night' }));
        await projector.project(row(6, 'api_req_combined_battle/battleresult', result));
        await projector.project(row(7, 'api_port/port', portApi()));
        await projector.project(row(8, 'api_req_practice/midnight_battle', practiceNight('practice-1')));
        await projector.project(row(9, 'api_req_practice/midnight_battle', practiceNight('practice-2')));

        expect(projector.currentReplay).toBeNull();
        const replay = await database.replays.get(3);
        expect(replay?.battles).toHaveLength(1);
        expect(replay?.battles[0]).toMatchObject({ node: 42, rank: 'S' });
        expect(replay?.battles[0].yasen).toMatchObject({ marker: 'night' });
        expect(replay?.battles.some(battle => battle.node === 0)).toBe(false);
    });

    it('出擊尚未回港時，演習夜戰也不併進最後一個出擊節點', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        const battle = fixture('6-5-ec_battle.json');

        await projector.project(row(1, 'api_get_member/require_info', {
            api_slot_item: [{ api_id: 201, api_slotitem_id: 301, api_level: 6, api_alv: 7 }],
        }));
        await projector.project(row(2, 'api_port/port', portApi()));
        await projector.project(row(3, 'api_req_map/start', {
            api_maparea_id: 6, api_mapinfo_no: 5, api_no: 42, api_color_no: 5,
        }, { api_deck_id: '1' }));
        await projector.project(row(4, 'api_req_combined_battle/ec_battle', battle));
        await projector.project(row(5, 'api_req_practice/midnight_battle', practiceNight('practice')));

        const replay = await database.replays.get(3);
        expect(replay?.battles).toHaveLength(1);
        expect(replay?.battles[0]).toMatchObject({ node: 42 });
        expect(replay?.battles[0].yasen).toBeUndefined();
    });
});

describe('EventProjector state-only 模式', () => {
    it('不存取 derived tables，但仍重建 sortie、replay 與 gauge context', async () => {
        const tables = mockTables();
        const projector = new EventProjector({ state: new GameState(), mode: 'state-only', tables });

        await projectAll(projector);

        expect(tables.sorties.put).not.toHaveBeenCalled();
        expect(tables.sorties.get).not.toHaveBeenCalled();
        expect(tables.sorties.where).not.toHaveBeenCalled();
        expect(tables.sorties.update).not.toHaveBeenCalled();
        expect(tables.factory.put).not.toHaveBeenCalled();
        expect(tables.replays.put).not.toHaveBeenCalled();
        expect(tables.replays.get).not.toHaveBeenCalled();
        expect(tables.expeditions.put).not.toHaveBeenCalled();
        expect(projector.currentSortieKey).toBe(3);
        expect(projector.currentReplay?.battles).toHaveLength(1);
        expect(projector.currentReplay?.battles[0]).toMatchObject({ node: 42, rank: 'S' });
        expect(projector.currentReplay?.battles[0].yasen).toMatchObject({ marker: 'night' });
        expect(projector.gaugeSeenUncleared.has(65)).toBe(true);
        expect(projector.gaugeBroken.has(65)).toBe(true);
    });
});

describe('EventProjector 寫入失敗傳播', () => {
    it('sorties put 失敗時 reject', async () => {
        const tables = mockTables();
        const failure = new Error('sorties put failure');
        tables.sorties.put.mockRejectedValue(failure);
        const state = new GameState();
        state.sortieInfo = { mapArea: 6, mapNo: 5, nodes: [{ id: 42, color: 5 }] };
        state.battleInfo = mockBattleInfo();
        const projector = new EventProjector({ state, tables });

        await expect(projector.project(row(1, 'api_req_sortie/battleresult', { api_win_rank: 'S' }))).rejects.toBe(failure);
    });

    it('factory put 失敗時 reject', async () => {
        const tables = mockTables();
        const failure = new Error('factory put failure');
        tables.factory.put.mockRejectedValue(failure);
        const projector = new EventProjector({ state: new GameState(), tables });

        await expect(projector.project(row(1, 'api_req_kousyou/createitem', fixture('kousyou_1.json')))).rejects.toBe(failure);
    });

    it('replays put 失敗時 reject', async () => {
        const tables = mockTables();
        const failure = new Error('replays put failure');
        tables.replays.put.mockRejectedValue(failure);
        const projector = new EventProjector({ state: new GameState(), tables });
        await projector.project(row(1, 'api_req_map/start', {
            api_maparea_id: 6, api_mapinfo_no: 5, api_no: 42, api_color_no: 5,
        }, { api_deck_id: '1' }));

        await expect(projector.project(row(2, 'api_req_combined_battle/ec_battle', fixture('6-5-ec_battle.json')))).rejects.toBe(failure);
    });

    it('expeditions put 失敗時 reject', async () => {
        const tables = mockTables();
        const failure = new Error('expeditions put failure');
        tables.expeditions.put.mockRejectedValue(failure);
        const projector = new EventProjector({ state: new GameState(), tables });

        await expect(projector.project(row(1, 'api_req_mission/result', {}, { api_deck_id: '1' }))).rejects.toBe(failure);
    });

    it('sorties clear update 失敗時 reject', async () => {
        const boss: SortieLogRow = {
            eventId: 9, sortieKey: 1, ts: 1_726_000_000_002, map: '6-5', node: 42, boss: true,
            kind: 'battle', rank: 'S', seiku: 1, enemyIds: [], enemyIdsEscort: [], drop: null, taiha: false,
        };
        const tables = mockTables([boss]);
        const failure = new Error('sorties update failure');
        tables.sorties.update.mockRejectedValue(failure);
        const projector = new EventProjector({ state: new GameState(), tables });
        await projector.project(row(1, 'api_get_member/mapinfo', mapInfo(65, false)));

        await expect(projector.project(row(3, 'api_get_member/mapinfo', mapInfo(65, true)))).rejects.toBe(failure);
    });

    it('projector reject 時 panel 使用的 maxId 指派模式不會前進', async () => {
        const failure = new Error('projection failure');
        const projector = { projectWithMode: vi.fn().mockRejectedValue(failure) };
        let maxId = 40;

        await expect((async () => {
            maxId = await projectEventAndAdvance(
                projector,
                row(41, 'api_port/port', {}),
                maxId,
                async eventId => eventId,
            );
        })()).rejects.toBe(failure);

        expect(maxId).toBe(40);
    });
});

// ── 基地空襲的真封包（samples/base-air-raid.json，2026-08-04 實機擷取） ──────────
// 這筆樣本確認三項封包契約：
//   ✅ 頂層 key 是 `api_destruction_battle`（掛在 api_req_map/next 上）
//   ✅ `api_lost_kind` 確實存在（本樣本值＝4；各值語意仍未知，只有這一個樣本）
//   ✅ 空襲的 `api_air_base_attack` 是**物件**（出擊時的陸航波次是陣列）——
//      故 sortie-detail 的 lbasWaves() 只認陣列是對的，不可為了「相容」而放寬。
// 節點類型 api_event_id=4／api_event_kind=6 亦與 map-node-kind 的 airRaid 對得上，
// 且 `api_destruction_battle` 提供了獨立的封包佐證。
// ── EO 擊破前後的真封包（samples/6-5-*-clear.json，2026-11-23 開發者實機擷取） ──
// 擊破後回港只送 api_port/port；要等再進出擊的海域選擇畫面，遊戲才送出反映擊破的 mapinfo。
describe('EO 擊破前後的真封包', () => {
    const before = fixture<{ api_data: any }>('6-5-mapinfo-before-clear.json').api_data;
    const after = fixture<{ api_data: any }>('6-5-mapinfo-after-clear.json').api_data;

    it('6-5 由擊破數 5/6 轉為已擊破，擊破後不再帶擊破數欄位', () => {
        const pick = (api: any) => api.api_map_info.find((m: any) => m.api_id === 65);
        expect(pick(before)).toMatchObject({ api_cleared: 0, api_defeat_count: 5, api_required_defeat_count: 6 });
        expect(pick(after).api_cleared).toBe(1);
        expect(pick(after)).not.toHaveProperty('api_defeat_count');
        expect(pick(after)).not.toHaveProperty('api_required_defeat_count');
    });

    it('battleresult 的 api_first_clear／api_get_exmap_rate：未擊破場為 0，擊破場為 1 與 "250"', () => {
        const result = fixture<{ api_data: any }>('6-5-battleresult-clear.json').api_data;
        expect(result.api_first_clear).toBe(1);
        expect(result.api_get_exmap_rate).toBe('250');
        const earlier = fixture<{ api_data: any }>('6-5-battleresult-before-clear.json').api_data;
        expect(earlier.api_member_exp).toBeLessThan(result.api_member_exp);
        expect(earlier.api_first_clear).toBe(0);
        expect(earlier.api_get_exmap_rate).toBe(0);
        expect(earlier.api_get_exmap_useitem_id).toBe(0);
    });

    it('前後兩筆 mapinfo 依序投影時，把 6-5 最近一場 Boss 戰標為擊破', async () => {
        const boss: SortieLogRow = {
            eventId: 9, sortieKey: 1, ts: 1_726_000_000_002, map: '6-5', node: 42, boss: true,
            kind: 'battle', rank: 'S', seiku: 1, enemyIds: [], enemyIdsEscort: [], drop: null, taiha: false,
        };
        const tables = mockTables([boss]);
        const projector = new EventProjector({ state: new GameState(), tables });
        await projector.project(row(1, 'api_get_member/mapinfo', before));
        expect(tables.sorties.update).not.toHaveBeenCalled();

        await projector.project(row(3, 'api_get_member/mapinfo', after));
        expect(tables.sorties.update).toHaveBeenCalledTimes(1);
        expect(tables.sorties.update).toHaveBeenCalledWith(9, { cleared: true, clearedBy: 'mapinfo' });
    });

    it('斬殺後備只看最近一次觀測未擊破之後的場次，且戰鬥當下已判定者不覆標', async () => {
        const base: SortieLogRow = {
            eventId: 0, sortieKey: 1, ts: 0, map: '6-5', node: 42, boss: true,
            kind: 'battle', rank: 'S', seiku: 1, enemyIds: [], enemyIdsEscort: [], drop: null, taiha: false,
        };
        const seen = 1_726_000_000_001;
        const older = { ...base, eventId: 7, ts: seen - 1 };
        const earlier = { ...base, eventId: 8, ts: seen + 1 };
        const latest = { ...base, eventId: 9, ts: seen + 2 };
        const otherMap = { ...base, eventId: 10, ts: seen + 3, map: '6-4' };

        const tables = mockTables([older, earlier, latest, otherMap]);
        const projector = new EventProjector({ state: new GameState(), tables });
        await projector.project(row(1, 'api_get_member/mapinfo', before));
        await projector.project(row(3, 'api_get_member/mapinfo', after));
        expect(tables.sorties.update).toHaveBeenCalledTimes(1);
        expect(tables.sorties.update).toHaveBeenCalledWith(9, { cleared: true, clearedBy: 'mapinfo' });

        const decided = mockTables([{ ...earlier, cleared: true, clearedBy: 'battle' }, latest]);
        const second = new EventProjector({ state: new GameState(), tables: decided });
        await second.project(row(1, 'api_get_member/mapinfo', before));
        await second.project(row(3, 'api_get_member/mapinfo', after));
        expect(decided.sorties.update).not.toHaveBeenCalled();

        const onlyOlder = mockTables([older, otherMap]);
        const third = new EventProjector({ state: new GameState(), tables: onlyOlder });
        await third.project(row(1, 'api_get_member/mapinfo', before));
        await third.project(row(3, 'api_get_member/mapinfo', after));
        expect(onlyOlder.sorties.update).not.toHaveBeenCalled();
    });
});

describe('基地空襲的真封包歸檔', () => {
    it('projector 讀得出 seiku／lost_kind／節點類型，且標記為 raid', async () => {
        const raid = fixture<{ api: any }>('base-air-raid.json').api;
        const tables = mockTables();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables });

        await projector.project(row(1, 'api_req_map/start',
            { api_maparea_id: 62, api_mapinfo_no: 1, api_no: 1, api_color_no: 4 }, { api_deck_id: '1' }));
        await projector.project(row(2, 'api_req_map/next', raid, { api_recovery_type: '0' }));

        const saved = tables.sorties.put.mock.calls.at(-1)![0] as SortieLogRow;
        expect(saved.kind).toBe('raid');
        expect(saved.map).toBe('62-1');
        expect(saved.node).toBe(11);
        expect(saved.seiku).toBe(4);            // api_air_base_attack.api_stage1.api_disp_seiku
        expect(saved.raidLostKind).toBe(4);     // api_lost_kind
        expect(saved.nodeEventId).toBe(4);
        expect(saved.nodeEventKind).toBe(6);
        expect(saved.rank).toBe('');
        expect(saved.boss).toBe(false);
    });

    it('空襲的 api_air_base_attack 是物件，不得被當成出擊波次陣列', () => {
        const raid = fixture<{ api: any }>('base-air-raid.json').api;
        const attack = raid.api_destruction_battle.api_air_base_attack;
        expect(Array.isArray(attack)).toBe(false);
        expect(attack.api_stage1.api_disp_seiku).toBe(4);
    });
});

describe('出擊帳單與基地航空隊補充', () => {
    const MATERIALS = [1000, 2000, 3000, 4000, 50, 60, 70, 80];

    function port(ship: Record<string, unknown>, materials = MATERIALS, extra: Record<string, unknown> = {}) {
        const base = portApi();
        return {
            ...base,
            api_ship: [{ ...base.api_ship[0], api_onslot: [10, 0], api_ndock_item: [0, 0], ...ship }],
            api_material: materials.map(api_value => ({ api_value })),
            ...extra,
        };
    }
    const mapStart = (id: number) => row(id, 'api_req_map/start',
        { api_maparea_id: 1, api_mapinfo_no: 5, api_no: 1, api_color_no: 4 }, { api_deck_id: '1' });
    const returned = (id: number) => row(id, 'api_port/port', port(
        { api_fuel: 80, api_bull: 70, api_onslot: [8, 0], api_ndock_item: [30, 60] },
        [1100, 2000, 2990, 4000, 50, 60, 71, 80],
    ));

    it('出擊開始到回港寫一列帳單，主鍵是 map/start 的 event id', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        for (const event of [row(1, 'api_port/port', port({})), mapStart(2), returned(3)]) await projector.project(event);

        expect(await database.sortieBills.toArray()).toEqual([{
            sortieKey: 2, ts: 1_726_000_000_002, map: '1-5',
            ships: [{ id: 101, masterId: 500, fuel: 20, ammo: 30, bauxite: 10, repairFuel: 30, repairSteel: 60 }],
            payable: [50, 30, 60, 10],
            balanceDelta: [100, 0, -10, 0],
            specialDelta: [0, 0, 1, 0],
            planesLost: 2, estimated: false, damagedShipIds: [101], lostShipIds: [],
        }]);
    });

    it('母港之後出現未追蹤的資材進出（任務領獎）時，餘額變動不可考', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        for (const event of [
            row(1, 'api_port/port', port({})),
            row(2, 'api_req_quest/clearitemget', { api_material: [50, 0, 0, 0], api_bounus: [] }, { api_quest_id: '201' }),
            mapStart(3), returned(4),
        ]) await projector.project(event);

        const [bill] = await database.sortieBills.toArray();
        expect(bill).toMatchObject({ sortieKey: 3, payable: [50, 30, 60, 10], balanceDelta: null, specialDelta: null });
    });

    it('已追蹤的封包（補給）不影響餘額可信度', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        for (const event of [
            row(1, 'api_port/port', port({})),
            row(2, 'api_req_hokyu/charge', { api_ship: [], api_material: [1000, 2000, 3000, 4000] }, { api_kind: '3' }),
            mapStart(3), returned(4),
        ]) await projector.project(event);

        expect((await database.sortieBills.toArray())[0]?.balanceDelta).toEqual([100, 0, -10, 0]);
    });

    it('沒有母港就開始的出擊不信任餘額；沒有出擊開始事件的回港不寫帳單', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        await projector.project(row(1, 'api_port/port', port({})));
        await projector.project(returned(2));
        expect(await database.sortieBills.count()).toBe(0);

        const fresh = new EventProjector({ state: projector.state, tables: database });
        for (const event of [mapStart(3), returned(4)]) await fresh.project(event);
        expect((await database.sortieBills.toArray())[0]).toMatchObject({ sortieKey: 3, balanceDelta: null });
    });

    it('出擊開始在 cursor 前（state-only）、回港在 cursor 後時仍寫帳單', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        await projector.projectWithMode(row(1, 'api_port/port', port({})), 'state-only');
        await projector.projectWithMode(mapStart(2), 'state-only');
        await projector.projectWithMode(returned(3), 'persist');

        expect((await database.sortieBills.toArray())[0]).toMatchObject({ sortieKey: 2, balanceDelta: [100, 0, -10, 0] });
    });

    it('不記錄的海域不寫帳單', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database, skipSortieMap: map => map === '1-5' });
        for (const event of [row(1, 'api_port/port', port({})), mapStart(2), returned(3)]) await projector.project(event);

        expect(await database.sortieBills.count()).toBe(0);
    });

    it('基地航空隊補充以補充前餘額相減；餘額不可信時花費存 null', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        const supply = (id: number) => row(id, 'api_req_air_corps/supply',
            { api_after_fuel: 970, api_after_bauxite: 3950 }, { api_area_id: '7', api_base_id: '1', api_squadron_id: '1' });
        await projector.project(row(1, 'api_port/port', port({})));
        await projector.project(supply(2));
        await projector.project(row(3, 'api_req_quest/clearitemget', { api_material: [0, 0, 0, 0] }, { api_quest_id: '201' }));
        await projector.project(supply(4));

        expect(await database.materialUse.orderBy('eventId').toArray()).toEqual([
            { eventId: 2, ts: 1_726_000_000_002, kind: 'airSupply', areaId: 7, fuel: 30, bauxite: 50 },
            { eventId: 4, ts: 1_726_000_000_004, kind: 'airSupply', areaId: 7, fuel: null, bauxite: null },
        ]);
    });

    it('基地航空隊補充前餘額不可信時，依被補中隊的缺機數×規則費率補洞；缺機數為 0 或解不出基地仍存 null', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        const squadron = (id: number, count: number) => ({ api_squadron_id: id, api_state: 1, api_count: count, api_max_count: 18 });
        const supply = (id: number, squadronId: string, base = '1') => row(id, 'api_req_air_corps/supply',
            { api_after_fuel: 970, api_after_bauxite: 3950, api_plane_info: [squadron(Number(squadronId), 18)] },
            { api_area_id: '7', api_base_id: base, api_squadron_id: squadronId });
        await projector.project(row(1, 'api_port/port', port({})));
        await projector.project(row(2, 'api_get_member/base_air_corps', [
            { api_area_id: 7, api_rid: 1, api_plane_info: [squadron(1, 12), squadron(2, 18)] },
        ]));
        // 任務領獎讓餘額不可信
        await projector.project(row(3, 'api_req_quest/clearitemget', { api_material: [0, 0, 0, 0] }, { api_quest_id: '201' }));
        await projector.project(supply(4, '1'));         // 缺 6 架：燃料 18、鋁土 30
        await projector.project(supply(5, '2'));         // 記錄為滿編（缺 0）：不當作沒有損失
        await projector.project(supply(6, '1', '9'));    // 解不出基地

        expect(await database.materialUse.orderBy('eventId').toArray()).toEqual([
            { eventId: 4, ts: 1_726_000_000_004, kind: 'airSupply', areaId: 7, fuel: 18, bauxite: 30 },
            { eventId: 5, ts: 1_726_000_000_005, kind: 'airSupply', areaId: 7, fuel: null, bauxite: null },
            { eventId: 6, ts: 1_726_000_000_006, kind: 'airSupply', areaId: 7, fuel: null, bauxite: null },
        ]);
    });

    it('入渠途中用桶記下槽內的艦，並清掉該艦的修理費', async () => {
        const database = createDb();
        const state = new GameState();
        const projector = new EventProjector({ state, tables: database });
        await projector.project(row(1, 'api_port/port', port({ api_ndock_item: [30, 60] }, MATERIALS, {
            api_ndock: [{ api_id: 1, api_state: 1, api_ship_id: 101, api_complete_time: 1_726_000_900_000 }],
        })));
        await projector.project(row(2, 'api_req_nyukyo/speedchange', {}, { api_ndock_id: '1' }));

        expect(await database.materialUse.toArray()).toEqual([
            { eventId: 2, ts: 1_726_000_000_002, kind: 'bucket', via: 'speedchange', shipId: 101 },
        ]);
        expect(state.ships.get(101)?.api_ndock_item).toEqual([0, 0]);
    });

    it('出擊開始時正在跑同海域支援遠征的艦隊另算一份，擊落數取戰鬥封包', async () => {
        const database = createDb();
        const projector = new EventProjector({ state: new GameState(), tables: database });
        const base = port({});
        const support = { ...base.api_ship[0], api_id: 104, api_ship_id: 600, api_lv: 50, api_fuel: 15, api_bull: 20 };
        const battle = fixture('61-5-jibun-rengou-node52.json').battles[2].data;   // 第 4 艦隊航空支援，擊落 4＋9
        for (const event of [
            row(1, 'api_start2/getData', {
                api_mst_ship: [
                    { api_id: 500, api_stype: 9, api_fuel_max: 100, api_bull_max: 100 },
                    { api_id: 600, api_stype: 2, api_fuel_max: 15, api_bull_max: 20 },
                ],
                api_mst_mission: [
                    { api_id: 301, api_disp_no: 'S1', api_maparea_id: 61, api_name: 'support', api_time: 15 },
                    { api_id: 5, api_disp_no: '05', api_maparea_id: 1, api_name: 'other', api_time: 90 },
                ],
            }),
            row(2, 'api_port/port', {
                ...base,
                api_ship: [base.api_ship[0], support, { ...support, api_id: 103 }],
                api_deck_port: [
                    { api_id: 1, api_ship: [101, -1, -1, -1, -1, -1], api_mission: [0, 0, 0, 0] },
                    { api_id: 2, api_ship: [-1, -1, -1, -1, -1, -1], api_mission: [0, 0, 0, 0] },
                    { api_id: 3, api_ship: [103, -1, -1, -1, -1, -1], api_mission: [1, 5, 0, 0] },
                    { api_id: 4, api_ship: [104, -1, -1, -1, -1, -1], api_mission: [1, 301, 0, 0] },
                ],
            }),
            row(3, 'api_req_map/start', { api_maparea_id: 61, api_mapinfo_no: 5, api_no: 1, api_color_no: 4 }, { api_deck_id: '1' }),
            row(4, 'api_req_sortie/battle', battle),
            returned(5),
        ]) await projector.project(event);

        // 驅逐 fuelMax 15 → 7.5 → 8；bullMax 20 × 80% → 16；13 架 × 5
        expect((await database.sortieBills.toArray())[0]?.support).toEqual([
            { deckId: 4, payable: [8, 16, 0, 65], planesLost: 13, estimated: false },
        ]);
    });

    it('單艦隊雷達射擊點 api_req_sortie/ld_shooting 會歸檔出擊紀錄與重播', async () => {
        const tables = mockTables();
        const projector = new EventProjector({ state: new GameState(), mode: 'persist', tables });
        const battle = {
            api_f_nowhps: [40, 40], api_f_maxhps: [40, 40],
            api_e_nowhps: [90], api_e_maxhps: [90],
            api_ship_ke: [1501],
            api_hougeki1: {
                api_at_eflag: [1], api_at_list: [0],
                api_df_list: [[1]], api_damage: [[31]],
            },
        };

        await projector.project(row(1, 'api_port/port', portApi()));
        await projector.project(row(2, 'api_req_map/start',
            { api_maparea_id: 62, api_mapinfo_no: 1, api_no: 12, api_color_no: 4 }, { api_deck_id: '1' }));
        await projector.project(row(3, 'api_req_sortie/ld_shooting', battle));
        await projector.project(row(4, 'api_req_sortie/battleresult', { api_win_rank: 'B' }));

        const savedReplay = tables.replays.put.mock.calls.at(-1)![0] as ReplayRow;
        expect(savedReplay.battles).toHaveLength(1);
        expect(savedReplay.battles[0]).toMatchObject({
            node: 12,
            data: battle,
            rank: 'B',
        });

        const savedSortie = tables.sorties.put.mock.calls.at(-1)![0] as SortieLogRow;
        expect(savedSortie).toMatchObject({
            map: '62-1',
            node: 12,
            kind: 'battle',
            rank: 'B',
            enemyIds: [1501],
            taiha: true,
        });
    });
});
