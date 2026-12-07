import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { KcDb } from '../utils/db';
import { EventProjector } from '../utils/event-projector';
import { remodelStep } from '../utils/remodel-goals';
import { remodelItemEntries } from '../utils/remodel-cost-label';
import { GameState } from '../utils/state';
import { LANGS, setLang, tFor } from '../utils/ui-i18n';
import { attemptUsed, developRecipeOf, devLogTableHtml, expandDevelopRows, isValidDevelopRecipe, planDevelopEdit } from '../entrypoints/overview/sections/dev-log';
import { remodelLogTableHtml } from '../entrypoints/overview/sections/remodel-log';

const databases: KcDb[] = [];
function createDb(): KcDb {
    const database = new KcDb(`kc-factory-consumption-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    databases.push(database);
    return database;
}

const portEvent = (materials: number[]) => ({
    api_basic: { api_nickname: 'test', api_level: 120, api_max_chara: 200, api_max_slotitem: 800 },
    api_material: materials.map((api_value, idx) => ({ api_id: idx + 1, api_value })),
    api_deck_port: [{ api_id: 1, api_name: '第1艦隊', api_ship: [1, -1, -1, -1, -1, -1], api_mission: [0, 0, 0, 0] }],
    api_ship: [{
        api_id: 1, api_ship_id: 156, api_lv: 99, api_nowhp: 70, api_maxhp: 70,
        api_fuel: 50, api_bull: 50, api_cond: 49, api_slot: [-1, -1, -1, -1],
        api_onslot: [0, 0, 0, 0], api_ndock_item: [0, 0], api_ndock_time: 0,
    }],
    api_ndock: [],
    api_combined_flag: 0,
});

afterEach(async () => {
    setLang('zh-TW');
    for (const database of databases.splice(0)) {
        database.close();
        await database.delete();
    }
});

describe('工廠消耗與 api_get_member/material', () => {
    it('改造後未回母港即開發：開發消耗只記請求配方，不混入改造的彈藥鋼材', async () => {
        const database = createDb();
        const state = new GameState();
        const projector = new EventProjector({ state, mode: 'persist', tables: database });

        // 起始餘額（母港）
        await projector.project({ id: 1, ts: 1_000, path: 'api_port/port', api: portEvent([100_000, 100_000, 100_000, 100_000, 500, 500, 500, 100]) });
        // 大和 → 大和改（耗 2500 彈藥、3000 鋼材），即使未收到 api_get_member/material 也不得汙染下一筆開發
        await projector.project({ id: 2, ts: 2_000, path: 'api_req_kaisou/remodeling', api: {}, req: { api_id: '1' } });
        // 開發 20/60/10/100 成功取得彗星（餘額同時反映改造與開發後的差）
        await projector.project({
            id: 3, ts: 3_000, path: 'api_req_kousyou/createitem',
            api: {
                api_create_flag: 1,
                api_material: [99_980, 97_440, 96_990, 99_900, 500, 500, 499, 100],
                api_get_items: [{ api_id: 9001, api_slotitem_id: 24 }],
            },
            req: { api_item1: '20', api_item2: '60', api_item3: '10', api_item4: '100', api_multiple_flag: '0' },
        });

        expect(state.lastDevelop?.used).toEqual([20, 60, 10, 100, 0, 0, 1, 0]);
        expect(state.materials).toEqual([99_980, 97_440, 96_990, 99_900, 500, 500, 499, 100]);
        const rows = await database.factory.toArray();
        expect(rows).toHaveLength(1);
        expect(rows[0].used).toEqual([20, 60, 10, 100, 0, 0, 1, 0]);
    });

    it('開發失敗不消耗開發資材；三連開發依試行次數計算四資源、依成功數計算開發資材', () => {
        const state = new GameState();
        // 即使資材尚未播種、或期間有自然回復，仍以請求配方與成敗計算
        state.applyEvent('api_req_kousyou/createitem', {
            api_create_flag: 0,
            api_material: [10_000, 10_000, 10_000, 10_000, 100, 100, 200, 50],
            api_get_items: [{ api_id: -1, api_slotitem_id: -1 }],
        }, { api_item1: '10', api_item2: '10', api_item3: '10', api_item4: '11', api_multiple_flag: '0' });
        expect(state.lastDevelop?.used).toEqual([10, 10, 10, 11, 0, 0, 0, 0]);

        // 三連開發（2 成功 1 失敗），且餘額含自然回復 +3/+3/+3/+1
        state.applyEvent('api_req_kousyou/createitem', {
            api_create_flag: 1,
            api_material: [9_943, 9_823, 9_973, 9_701, 100, 100, 198, 50],
            api_get_items: [
                { api_id: -1, api_slotitem_id: -1 },
                { api_id: 9002, api_slotitem_id: 1 },
                { api_id: 9003, api_slotitem_id: 37 },
            ],
        }, { api_item1: '20', api_item2: '60', api_item3: '10', api_item4: '100', api_multiple_flag: '1' });
        expect(state.lastDevelop?.used).toEqual([60, 180, 30, 300, 0, 0, 2, 0]);
    });

    it('缺請求配方時退回餘額差，仍排除高速材與螺絲並以成功數計開發資材', () => {
        const state = new GameState();
        state.applyEvent('api_port/port', portEvent([1_000, 1_000, 1_000, 1_000, 50, 50, 50, 50]));
        state.applyEvent('api_req_kousyou/createitem', {
            api_create_flag: 1,
            api_material: [980, 940, 990, 900, 49, 48, 40, 47],
            api_get_items: [{ api_id: 9004, api_slotitem_id: 24 }],
        });
        expect(state.lastDevelop?.used).toEqual([20, 60, 10, 100, 0, 0, 1, 0]);
    });

    it('api_get_member/material 即時同步八項資材並恢復 EventProjector 的餘額可信狀態', async () => {
        const database = createDb();
        const state = new GameState();
        const projector = new EventProjector({ state, mode: 'persist', tables: database });

        await projector.project({ id: 1, ts: 1_000, path: 'api_port/port', api: portEvent([100_000, 100_000, 100_000, 100_000, 500, 500, 500, 100]) });
        expect(projector.materialsTracked).toBe(true);

        await projector.project({ id: 2, ts: 2_000, path: 'api_req_kaisou/remodeling', api: {}, req: { api_id: '1' } });
        expect(projector.materialsTracked).toBe(false);

        // 改造後遊戲直接送 api_get_member/material（頂層 8 筆物件陣列）
        await projector.project({
            id: 3, ts: 2_100, path: 'api_get_member/material',
            api: [
                { api_id: 1, api_value: 100_000 },
                { api_id: 2, api_value: 97_500 },
                { api_id: 3, api_value: 97_000 },
                { api_id: 4, api_value: 100_000 },
                { api_id: 5, api_value: 500 },
                { api_id: 6, api_value: 500 },
                { api_id: 7, api_value: 500 },
                { api_id: 8, api_value: 100 },
            ],
        });
        expect(state.materials).toEqual([100_000, 97_500, 97_000, 100_000, 500, 500, 500, 100]);
        expect(projector.materialsTracked).toBe(true);
    });

    it('裝備改修優先取 remodel_slotlist 與 remodel_slotlist_detail 配方，不被前置改造或入渠汙染', () => {
        const state = new GameState();
        state.applyEvent('api_port/port', portEvent([100_000, 100_000, 100_000, 100_000, 500, 500, 500, 100]));
        state.applyEvent('api_get_member/slot_item', [{ api_id: 20581, api_slotitem_id: 36, api_level: 8, api_locked: 1 }]);
        // 未經母港先改造（扣 2500 彈藥、3000 鋼材），假設未收到 material 快照
        state.applyEvent('api_req_kaisou/remodeling', {}, { api_id: '1' });

        state.applyEvent('api_req_kousyou/remodel_slotlist', [{
            api_id: 315, api_slot_id: 36,
            api_req_fuel: 30, api_req_bull: 150, api_req_steel: 310, api_req_bauxite: 10,
            api_req_buildkit: 3, api_req_remodelkit: 1,
        }]);
        state.applyEvent('api_req_kousyou/remodel_slotlist_detail', {
            api_req_buildkit: 3, api_req_remodelkit: 1,
            api_certain_buildkit: 5, api_certain_remodelkit: 4,
        }, { api_id: '315', api_slot_id: '20581' });

        // 一般改修
        state.applyEvent('api_req_kousyou/remodel_slot', {
            api_remodel_flag: 1,
            api_after_material: [99_970, 97_350, 96_690, 99_990, 500, 500, 497, 99],
            api_after_slot: { api_id: 20581, api_slotitem_id: 36, api_level: 9, api_locked: 1 },
        }, { api_id: '315', api_slot_id: '20581', api_certain_flag: '0' });
        expect(state.lastImprove?.used).toEqual([30, 150, 310, 10, 0, 0, 3, 1]);

        // 確実化改修
        state.applyEvent('api_req_kousyou/remodel_slotlist_detail', {
            api_req_buildkit: 3, api_req_remodelkit: 1,
            api_certain_buildkit: 5, api_certain_remodelkit: 4,
        }, { api_id: '315', api_slot_id: '20581' });
        state.applyEvent('api_req_kousyou/remodel_slot', {
            api_remodel_flag: 1,
            api_after_material: [99_940, 97_200, 96_380, 99_980, 500, 500, 492, 95],
            api_after_slot: { api_id: 20581, api_slotitem_id: 36, api_level: 10, api_locked: 1 },
        }, { api_id: '315', api_slot_id: '20581', api_certain_flag: '1' });
        expect(state.lastImprove?.used).toEqual([30, 150, 310, 10, 0, 0, 5, 4]);

        // 沒有新的確認畫面時不重複沿用舊 pending，退回餘額差且不混入高速修復材
        state.applyEvent('api_req_kousyou/remodel_slot', {
            api_remodel_flag: 0,
            api_after_material: [99_910, 97_050, 96_070, 99_970, 499, 499, 489, 94],
        }, { api_id: '315', api_slot_id: '20581', api_certain_flag: '0' });
        expect(state.lastImprove?.used).toEqual([30, 150, 310, 10, 0, 0, 3, 1]);
    });

    it('艦娘改造記錄 lastRemodel 並與開發／改修分離，改造紀錄表區分確定值、推算值與不可考', () => {
        const state = new GameState();
        state.applyEvent('api_start2/getData', {
            api_mst_ship: [
                { api_id: 131, api_name: '大和', api_stype: 9, api_afterlv: 60, api_aftershipid: '136', api_afterbull: 2500, api_afterfuel: 3000 },
                { api_id: 136, api_name: '大和改', api_stype: 9, api_afterlv: 88, api_aftershipid: '911', api_afterbull: 8800, api_afterfuel: 9900 },
                { api_id: 911, api_name: '大和改二', api_stype: 9, api_afterlv: 0, api_aftershipid: '0', api_afterbull: 0, api_afterfuel: 0 },
            ],
            api_mst_shipupgrade: [
                { api_id: 911, api_current_ship_id: 136, api_drawing_count: 2, api_catapult_count: 1, api_report_count: 1, api_aviation_mat_count: 0, api_arms_mat_count: 0, api_tech_count: 0, api_boiler_count: 0 },
            ],
            api_mst_slotitem: [],
        });
        state.applyEvent('api_port/port', {
            ...portEvent([100_000, 100_000, 100_000, 100_000, 500, 500, 500, 100]),
            api_ship: [{
                api_id: 42, api_ship_id: 131, api_lv: 60, api_nowhp: 93, api_maxhp: 93,
                api_fuel: 250, api_bull: 300, api_cond: 49, api_slot: [-1, -1, -1, -1],
                api_onslot: [0, 0, 0, 0], api_ndock_item: [0, 0], api_ndock_time: 0,
            }],
        });

        state.applyEvent('api_req_kaisou/remodeling', { api_result: 1, api_result_msg: '成功' }, { api_id: '42' });
        expect(state.lastRemodel).toEqual({ shipId: 42, fromMst: 131, toMst: 136 });

        const yamatoKaiStep = remodelStep(state, 131);
        const yamatoK2Step = remodelStep(state, 136);
        expect(yamatoKaiStep?.cost).toMatchObject({ ammo: 2500, steel: 3000 });
        expect(remodelItemEntries(state, yamatoK2Step!.cost).map(entry => [entry.key, entry.count, entry.estimated])).toEqual(
            expect.arrayContaining([
                ['blueprint', 2, false],
                ['catapult', 1, false],
                ['report', 1, false],
            ]),
        );

        const html = remodelLogTableHtml([
            { eventId: 1, ts: 1_726_000_000_000, shipId: 42, fromMst: 131, step: yamatoKaiStep },
            { eventId: 2, ts: 1_726_000_010_000, shipId: 42, fromMst: 136, step: yamatoK2Step },
            { eventId: 3, ts: 1_726_000_020_000, shipId: 99, fromMst: 9999, step: null },
        ], ['time', 'ship', 'ammo', 'steel', 'items', 'devmat', 'torch', 'screw'], { state } as any);
        expect(html).toContain('2,500');
        expect(html).toContain('3,000');
        expect(html).toContain('×2');
        expect(html).toContain('≈');
        expect(html).toContain(tFor('zh-TW', 'ov.glUnknown'));

        for (const { code } of LANGS) {
            expect(tFor(code, 'factory.latestRemodel')).not.toBe('factory.latestRemodel');
            expect(tFor(code, 'ov.facSubRemodel')).not.toBe('ov.facSubRemodel');
            expect(tFor(code, 'ov.remodelLog')).not.toBe('ov.remodelLog');
            for (const key of ['ov.devEdit', 'ov.devEditCancel', 'ov.devEditSave', 'ov.devEditHint', 'ov.devEditDeleteAria',
                'ov.devEditRecipeAria', 'ov.devEditInvalid', 'ov.devEditConfirm', 'ov.devEditFailed']) {
                expect(tFor(code, key)).not.toBe(key);
            }
        }
    });

    it('開發紀錄編輯模式：修正單次配方依現行規則重算消耗，勾選刪除整次開發（三連一併），刪除優先', () => {
        const state = new GameState();
        const source = [
            {
                eventId: 77, ts: 1_726_000_000_000, kind: 'develop' as const,
                // 改造後開發被前置餘額變動污染的那種紀錄
                used: [20, 2560, 3010, 100, 0, 0, 1, 0], secretary: 156,
                results: [{ mst: 24 }],
            },
            {
                eventId: 78, ts: 1_726_000_010_000, kind: 'develop' as const,
                used: [60, 180, 30, 300, 0, 0, 2, 0], secretary: 156,
                results: [{ mst: -1 }, { mst: 1 }, { mst: 37 }],
            },
            {
                eventId: 79, ts: 1_726_000_020_000, kind: 'develop' as const,
                used: [61, 180, 30, 300, 0, 0, 3, 0], secretary: 156,
                results: [{ mst: -1 }, { mst: -1 }, { mst: 37 }],
            },
        ];
        expect(developRecipeOf(source[0])).toEqual([20, 2560, 3010, 100]);
        expect(developRecipeOf(source[1])).toEqual([20, 60, 10, 100]);
        expect(developRecipeOf(source[2])).toEqual([20.33, 60, 10, 100]);
        expect(isValidDevelopRecipe(developRecipeOf(source[0]))).toBe(false);
        expect(isValidDevelopRecipe(developRecipeOf(source[1]))).toBe(true);
        expect(isValidDevelopRecipe(developRecipeOf(source[2]))).toBe(false);

        const expanded = expandDevelopRows(source);
        expect(expanded.map(r => [r.eventId, r.resultIndex])).toEqual([[77, 0], [78, 0], [78, 1], [78, 2], [79, 0], [79, 1], [79, 2]]);
        const cols = [{ id: 'fuel', labelKey: 'mat.fuel.full', cell: () => 'x' }] as any;
        expect(devLogTableHtml(expanded, cols, { state } as any)).not.toMatch(/vl-pick|vl-recipe/);
        const html = devLogTableHtml(expanded, cols, { state } as any, { deletes: new Set([78]), recipes: new Map() });
        // 每列一個刪除方框；同一次開發的三列一起勾選
        expect(html.match(/class="vl-pick"/g)).toHaveLength(7);
        expect(html.match(/data-event-id="78" aria-label="[^"]*" checked/g)).toHaveLength(3);
        // 配方輸入框只在每次開發的第一列出現，預設為反推的單次配方
        expect(html.match(/class="vl-recipe"/g)).toHaveLength(3);
        expect(html).toContain('data-event-id="77" data-mat="0" min="10" max="300" step="1" inputmode="numeric" value="20"');

        const plan = planDevelopEdit(source, new Set([79]), new Map([[77, [20, 60, 10, 100]], [79, [20, 60, 10, 100]]]));
        expect(plan.deleteIds).toEqual([79]);
        expect(plan.putRows).toEqual([{ ...source[0], used: [20, 60, 10, 100, 0, 0, 1, 0] }]);
        expect(plan.nextSource.map(row => row.eventId)).toEqual([77, 78]);

        // 三連開發修正：四資源 × 3、開發資材＝成功件數
        const triple = planDevelopEdit(source, new Set(), new Map([[78, [10, 10, 10, 10]]]));
        expect(triple.putRows[0].used).toEqual([30, 30, 30, 30, 0, 0, 2, 0]);
        expect(() => planDevelopEdit(source, new Set(), new Map([[78, [9, 10, 10, 10]]]))).toThrow(RangeError);
    });
    it('三連開發拆成三列時每列只顯示該次試行的消耗，各列加總等於原紀錄', () => {
        const triple = {
            eventId: 90, ts: 1_726_000_030_000, kind: 'develop' as const,
            used: [60, 180, 30, 300, 0, 0, 2, 0], secretary: 156,
            results: [{ mst: -1 }, { mst: 1 }, { mst: 37 }],
        };
        const rows = expandDevelopRows([triple]);
        expect(rows.map(row => [0, 1, 2, 3].map(i => attemptUsed(row, i)))).toEqual([
            [20, 60, 10, 100], [20, 60, 10, 100], [20, 60, 10, 100],
        ]);
        // 失敗那次不耗開發資材
        expect(rows.map(row => attemptUsed(row, 6))).toEqual([0, 1, 1]);
        // 舊規則記下的開發資材（＝試行次數）與成功件數對不上時平均分攤
        const legacy = expandDevelopRows([{ ...triple, used: [60, 180, 30, 300, 0, 0, 3, 0] }]);
        expect(legacy.map(row => attemptUsed(row, 6))).toEqual([1, 1, 1]);
        // 單次開發照原值
        const single = expandDevelopRows([{ ...triple, used: [20, 60, 10, 100, 0, 0, 1, 0], results: [{ mst: 24 }] }]);
        expect([0, 1, 2, 3, 6].map(i => attemptUsed(single[0], i))).toEqual([20, 60, 10, 100, 1]);
    });
});
