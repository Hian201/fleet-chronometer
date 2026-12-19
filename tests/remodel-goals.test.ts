// 改造目標：路徑、消耗與庫存分配。master 取自 samples/start2-master.json（真實 start2 子集）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../utils/state';
import { SHIP_EXP_TOTAL } from '../utils/remodel-cost-data';
import {
    goalsFromRows, goalsToRows, planRemodelGoals, remodelPath, remodelStep, remodelStockOf, remodelTargets,
    type GoalShip,
} from '../utils/remodel-goals';
import { goalCandidatesHtml, goalCandidateStypes, goalsHtml } from '../entrypoints/overview/sections/goals';
import { setLang, t } from '../utils/ui-i18n';
import '../utils/state-display';

const master = JSON.parse(readFileSync(new URL('../samples/start2-master.json', import.meta.url), 'utf8'));
const state = new GameState();
state.applyEvent('api_start2/getData', master.api_data ?? master);

const YAMATO = 131, YAMATO_KAI = 136, YAMATO_K2 = 911, YAMATO_K2J = 916;
const ISE_KAI = 82, ISE_K2 = 553;
const SUZUYA_KAI = 129, SUZUYA_K2 = 503, SUZUYA_KOU_K2 = 508;

describe('remodelStep', () => {
    it('大和改→大和改二：道具取自 shipupgrade，彈藥鋼材取自 mst_ship', () => {
        expect(remodelStep(state, YAMATO_KAI)).toEqual({
            from: YAMATO_KAI, to: YAMATO_K2, level: 88,
            // 用了設計圖 → 通則下不耗開發資材；gunMat 來自例外表
            cost: { ammo: 9900, steel: 9800, blueprint: 3, report: 1, boiler: 2, gunMat: 3 },
        });
    });

    it('伊勢改→伊勢改二：例外表的開發資材優先於「用設計圖不耗」的通則', () => {
        expect(remodelStep(state, ISE_KAI)?.cost).toEqual({
            ammo: 4800, steel: 7200, blueprint: 2, catapult: 1, report: 1, devmat: 80,
        });
    });

    it('鈴谷改二→航改二：用了設計圖仍依鋼材量耗開發資材（例外艦）', () => {
        // 鋼材 4700 落在 4500–5499 → 10
        expect(remodelStep(state, SUZUYA_K2)?.cost).toMatchObject({ blueprint: 1, steel: 4700, devmat: 10, torch: 20 });
    });

    it('最終形態與未知 id 回傳 null', () => {
        expect(remodelStep(state, 999999)).toBeNull();
        const final = [...state.master].find(([, ship]) => ship.afterShipId === 0)![0];
        expect(remodelStep(state, final)).toBeNull();
    });

    it('大和 api_boiler_count 缺鍵補值：缺鍵時 136→911 為 2、916→911 為 0；有鍵時以主檔為準', () => {
        const makeState = (upgradeRow: Record<string, unknown>) => {
            const s = new GameState();
            s.applyEvent('api_start2/getData', {
                api_mst_ship: [
                    { api_id: 136, api_name: '大和改', api_stype: 9, api_afterlv: 88, api_aftershipid: '911', api_afterbull: 9900, api_afterfuel: 9800 },
                    { api_id: 916, api_name: '大和改二重', api_stype: 10, api_afterlv: 88, api_aftershipid: '911', api_afterbull: 4800, api_afterfuel: 5500 },
                    { api_id: 911, api_name: '大和改二', api_stype: 9, api_afterlv: 0, api_aftershipid: '0', api_afterbull: 0, api_afterfuel: 0 },
                ],
                api_mst_shipupgrade: [upgradeRow],
                api_mst_slotitem: [],
            });
            return s;
        };
        const base = { api_id: 911, api_drawing_count: 0, api_catapult_count: 0, api_report_count: 0, api_aviation_mat_count: 0, api_arms_mat_count: 0, api_tech_count: 0 };
        expect(remodelStep(makeState({ ...base, api_current_ship_id: 136 }), YAMATO_KAI)?.cost.boiler).toBe(2);
        expect(remodelStep(makeState({ ...base, api_current_ship_id: 916 }), YAMATO_K2J)?.cost.boiler).toBeUndefined();
        expect(remodelStep(makeState({ ...base, api_current_ship_id: 136, api_boiler_count: 0 }), YAMATO_KAI)?.cost.boiler).toBeUndefined();
        expect(remodelStep(makeState({ ...base, api_current_ship_id: 136, api_boiler_count: 2 }), YAMATO_KAI)?.cost.boiler).toBe(2);
    });

    it.each([
        [322, 980, 88, { ammo: 460, steel: 580, report: 1, armsMat: 1, devmat: 30, torch: 15, arsenalMat: 1 }, undefined],
        [399, 754, 84, { ammo: 380, steel: 480, devmat: 20, torch: 20, arsenalMat: 2 }, [{ gearMst: 210, minStar: 0, count: 2 }, { gearMst: 522, minStar: 4, count: 1 }]],
        [354, 755, 74, { ammo: 480, steel: 440, devmat: 32, torch: 16, arsenalMat: 2 }, [{ gearMst: 28, minStar: 4, count: 1 }, { gearMst: 266, minStar: 4, count: 2 }]],
        [355, 756, 74, { ammo: 440, steel: 480, devmat: 32, torch: 16, arsenalMat: 2 }, [{ gearMst: 28, minStar: 4, count: 1 }, { gearMst: 27, minStar: 8, count: 1 }]],
        [246, 757, 57, { ammo: 270, steel: 170, report: 1, devmat: 27, torch: 27, arsenalMat: 1 }, [{ gearMst: 40, minStar: 2, count: 3 }]],
        [488, 750, 93, { ammo: 610, steel: 550, devmat: 55, torch: 22, arsenalMat: 3 }, [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 30, minStar: 4, count: 1 }]],
        [158, 751, 92, { ammo: 630, steel: 550, devmat: 55, torch: 22, arsenalMat: 3 }, [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 28, minStar: 4, count: 1 }]],
        [649, 752, 90, { ammo: 440, steel: 480, devmat: 36, torch: 18, arsenalMat: 2 }, [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 28, minStar: 4, count: 1 }]],
        [264, 753, 77, { ammo: 680, steel: 760, devmat: 120, torch: 36, arsenalMat: 4 }, [{ gearMst: 129, minStar: 10, count: 2 }, { gearMst: 30, minStar: 4, count: 1 }]],
    ])('2026-11/12 新改造消耗：%i → %i（不把鋼材計入燃料）', (from, to, level, cost, gears) => {
        const step = remodelStep(state, from)!;
        expect(step).toEqual(gears ? { from, to, level, cost, gears } : { from, to, level, cost });
        expect(step.cost.fuel).toBeUndefined();
    });
});

describe('remodelTargets／remodelPath', () => {
    it('可逆改裝的環上每個形態各出現一次', () => {
        expect(remodelTargets(state, YAMATO)).toEqual([YAMATO_KAI, YAMATO_K2, YAMATO_K2J]);
        expect(remodelTargets(state, SUZUYA_K2)).toEqual([SUZUYA_KOU_K2]);
    });

    it('路徑逐段列出；到不了的形態為 null', () => {
        expect(remodelPath(state, YAMATO, YAMATO_K2)?.map(step => step.to)).toEqual([YAMATO_KAI, YAMATO_K2]);
        expect(remodelPath(state, YAMATO_K2, YAMATO_K2)).toEqual([]);
        expect(remodelPath(state, YAMATO_K2, ISE_K2)).toBeNull();
        expect(remodelPath(state, SUZUYA_KOU_K2, SUZUYA_KAI)).toBeNull();
    });
});

describe('planRemodelGoals', () => {
    const ships = new Map<number, GoalShip>([
        [1, { id: 1, masterId: YAMATO, lv: 70, exp: SHIP_EXP_TOTAL[70] }],
        [2, { id: 2, masterId: ISE_KAI, lv: 90, exp: SHIP_EXP_TOTAL[90] }],
        [3, { id: 3, masterId: ISE_K2, lv: 99, exp: 1000000 }],
    ]);

    it('多段改造加總消耗，等級取各段最大值，經驗差以累計表計算', () => {
        const { plans } = planRemodelGoals(state, [{ shipId: 1, targetMst: YAMATO_K2 }], ships, {});
        const [plan] = plans;
        expect(plan.status).toBe('active');
        expect(plan.level).toEqual({ need: 88, have: 70, gap: 18, expGap: SHIP_EXP_TOTAL[88] - SHIP_EXP_TOTAL[70] });
        // 大和→改 2500／3000，改→改二 9900／9800
        expect(plan.lines.find(line => line.key === 'ammo')).toMatchObject({ need: 12400, available: null, short: null });
        expect(plan.lines.find(line => line.key === 'steel')?.need).toBe(12800);
        expect(plan.lines.find(line => line.key === 'gunMat')).toMatchObject({ need: 3, estimated: true });
        expect(plan.lines.find(line => line.key === 'blueprint')?.estimated).toBe(false);
    });

    it('庫存依目標順序分配，後面的目標只看得到剩餘量', () => {
        const goals = [{ shipId: 1, targetMst: YAMATO_K2 }, { shipId: 2, targetMst: ISE_K2 }];
        const { plans, totals } = planRemodelGoals(state, goals, ships, { blueprint: 4, report: 5 });
        const line = (index: number, key: string) => plans[index].lines.find(l => l.key === key);
        expect(line(0, 'blueprint')).toMatchObject({ need: 3, available: 4, short: 0 });
        expect(line(1, 'blueprint')).toMatchObject({ need: 2, available: 1, short: 1 });
        expect(line(1, 'report')).toMatchObject({ need: 1, available: 4, short: 0 });
        // 沒給庫存的項目是不可考，不是缺
        expect(line(1, 'catapult')).toMatchObject({ need: 1, available: null, short: null });
        expect(totals.find(t => t.key === 'blueprint')).toMatchObject({ need: 5, stock: 4, short: 1 });
        expect(plans[1].level).toMatchObject({ gap: 0, expGap: 0 });
    });

    it('已達成、艦不在名冊、到不了的目標不佔庫存', () => {
        const goals = [
            { shipId: 3, targetMst: ISE_K2 }, { shipId: 99, targetMst: ISE_K2 },
            { shipId: 3, targetMst: YAMATO_K2 }, { shipId: 2, targetMst: ISE_K2 },
        ];
        const { plans } = planRemodelGoals(state, goals, ships, { blueprint: 2 });
        expect(plans.map(plan => plan.status)).toEqual(['done', 'ship-missing', 'no-path', 'active']);
        expect(plans[3].lines.find(line => line.key === 'blueprint')).toMatchObject({ available: 2, short: 0 });
    });

    it('裝備消耗依目標順序分配庫存；未收到裝備庫存時為 null；跨目標加總', () => {
        const gearShips = new Map<number, GoalShip>([
            [10, { id: 10, masterId: 354, lv: 80, exp: SHIP_EXP_TOTAL[80] }], // 嵐改 → 嵐改襲 (28★4×1, 266★4×2)
            [11, { id: 11, masterId: 355, lv: 80, exp: SHIP_EXP_TOTAL[80] }], // 萩風改 → 萩風改偵 (28★4×1, 27★8×1)
        ]);
        const goals = [{ shipId: 10, targetMst: 755 }, { shipId: 11, targetMst: 756 }];
        const stockMap = new Map<string, number>([['28:4', 1], ['266:4', 2], ['27:8', 0]]);
        const { plans, gearTotals } = planRemodelGoals(state, goals, gearShips, {}, (mst, minStar) => stockMap.get(`${mst}:${minStar}`) ?? null);
        expect(plans[0].gears).toEqual([
            { gearMst: 28, minStar: 4, need: 1, available: 1, short: 0, estimated: true },
            { gearMst: 266, minStar: 4, need: 2, available: 2, short: 0, estimated: true },
        ]);
        expect(plans[1].gears).toEqual([
            { gearMst: 28, minStar: 4, need: 1, available: 0, short: 1, estimated: true },
            { gearMst: 27, minStar: 8, need: 1, available: 0, short: 1, estimated: true },
        ]);
        expect(gearTotals).toEqual([
            { gearMst: 28, minStar: 4, need: 2, stock: 1, short: 1, estimated: true },
            { gearMst: 266, minStar: 4, need: 2, stock: 2, short: 0, estimated: true },
            { gearMst: 27, minStar: 8, need: 1, stock: 0, short: 1, estimated: true },
        ]);
        const unknown = planRemodelGoals(state, goals, gearShips, {});
        expect(unknown.plans[0].gears[0]).toMatchObject({ available: null, short: null });
    });

    it('數量夠但含鎖定或裝備中的裝備時標 inUse、不算缺口；分配先用空閒的', () => {
        const gearShips = new Map<number, GoalShip>([
            [10, { id: 10, masterId: 354, lv: 80, exp: SHIP_EXP_TOTAL[80] }], // 嵐改 → 嵐改襲 (28★4×1, 266★4×2)
            [11, { id: 11, masterId: 355, lv: 80, exp: SHIP_EXP_TOTAL[80] }], // 萩風改 → 萩風改偵 (28★4×1, 27★8×1)
        ]);
        const goals = [{ shipId: 10, targetMst: 755 }, { shipId: 11, targetMst: 756 }];
        // 22号★4 有 2 件、其中 1 件鎖定；C型改二★4 有 2 件、全部鎖定；13号★8 有 1 件未鎖定。
        const all = new Map<string, number>([['28:4', 2], ['266:4', 2], ['27:8', 1]]);
        const unlocked = new Map<string, number>([['28:4', 1], ['266:4', 0], ['27:8', 1]]);
        const { plans, gearTotals } = planRemodelGoals(state, goals, gearShips, {},
            (mst, minStar) => all.get(`${mst}:${minStar}`) ?? null,
            (mst, minStar) => unlocked.get(`${mst}:${minStar}`) ?? null);
        expect(plans[0].gears).toEqual([
            { gearMst: 28, minStar: 4, need: 1, available: 2, short: 0, estimated: true },
            { gearMst: 266, minStar: 4, need: 2, available: 2, short: 0, estimated: true, inUse: true },
        ]);
        // 嵐改先拿走唯一未鎖定的 22号，萩風改分到的是鎖定那件。
        expect(plans[1].gears).toEqual([
            { gearMst: 28, minStar: 4, need: 1, available: 1, short: 0, estimated: true, inUse: true },
            { gearMst: 27, minStar: 8, need: 1, available: 1, short: 0, estimated: true },
        ]);
        expect(gearTotals.map(line => [line.gearMst, line.short, line.inUse ?? false])).toEqual([
            [28, 0, true], [266, 0, true], [27, 0, false],
        ]);
        // 數量本身不夠時只算缺口，不另標鎖定。
        const lacking = planRemodelGoals(state, [goals[0]], gearShips, {}, () => 1, () => 0);
        expect(lacking.plans[0].gears.find(line => line.gearMst === 266)).toMatchObject({ need: 2, available: 1, short: 1 });
        expect(lacking.plans[0].gears.find(line => line.gearMst === 266)?.inUse).toBeUndefined();
    });

    it('slotItemCount 依星等門檻計數；未取得裝備清單時回傳 null', () => {
        const s = new GameState();
        s.applyEvent('api_start2/getData', master.api_data ?? master);
        expect(s.slotItemCount(266, 4)).toBeNull();
        s.applyEvent('api_get_member/slot_item', [
            { api_id: 1, api_slotitem_id: 266, api_level: 3 },
            { api_id: 2, api_slotitem_id: 266, api_level: 4 },
            { api_id: 3, api_slotitem_id: 266, api_level: 10 },
            { api_id: 4, api_slotitem_id: 28, api_level: 4 },
        ]);
        expect(s.slotItemCount(266, 0)).toBe(3);
        expect(s.slotItemCount(266, 4)).toBe(2);
        expect(s.slotItemCount(266, 10)).toBe(1);
        expect(s.slotItemCount(28, 4)).toBe(1);
        // ★5 以上也符合 ★+4 門檻（wikiwiki「★+4以上」）；freeOnly 排除鎖定與裝在艦上（含補強增設）的。
        s.applyEvent('api_get_member/slot_item', [
            { api_id: 1, api_slotitem_id: 266, api_level: 5, api_locked: 1 },
            { api_id: 2, api_slotitem_id: 266, api_level: 4, api_locked: 0 },
            { api_id: 3, api_slotitem_id: 266, api_level: 4, api_locked: 0 },
            { api_id: 4, api_slotitem_id: 266, api_level: 4, api_locked: 0 },
        ]);
        s.ships.set(10, { api_id: 10, api_slot: [3, -1], api_slot_ex: 4 });
        expect(s.slotItemCount(266, 4)).toBe(4);
        expect(s.slotItemCount(266, 4, true)).toBe(1);
    });
});

describe('goalsHtml 與艦種篩選', () => {
    it('候選艦種標籤依同名艦種消歧，並可依艦種篩選；卡片與合計顯示改造裝備列', () => {
        setLang('zh-TW');
        const s = new GameState();
        s.applyEvent('api_start2/getData', master.api_data ?? master);
        s.applyEvent('api_port/port', {
            api_material: [{ api_value: 99999 }, { api_value: 99999 }, { api_value: 99999 }, { api_value: 99999 }, { api_value: 999 }, { api_value: 999 }, { api_value: 999 }, { api_value: 999 }],
            api_ship: [
                { api_id: 101, api_ship_id: 354, api_lv: 80, api_exp: [SHIP_EXP_TOTAL[80]], api_soku: 10 }, // 嵐改 (DD, stype 2)
                { api_id: 102, api_ship_id: 355, api_lv: 80, api_exp: [SHIP_EXP_TOTAL[80]], api_soku: 10 }, // 萩風改 (DD, stype 2)
                { api_id: 201, api_ship_id: 78, api_lv: 70, api_exp: [SHIP_EXP_TOTAL[70]], api_soku: 10 },  // 金剛 (高速戰艦, stype 8)
                { api_id: 202, api_ship_id: 131, api_lv: 70, api_exp: [SHIP_EXP_TOTAL[70]], api_soku: 5 },  // 大和 (戰艦, stype 9)
            ],
            api_deck_port: [],
        });
        s.applyEvent('api_get_member/slot_item', [
            { api_id: 1, api_slotitem_id: 28, api_level: 4 },
            { api_id: 2, api_slotitem_id: 266, api_level: 4 },
            { api_id: 3, api_slotitem_id: 266, api_level: 6, api_locked: 1 },
        ]);
        const stypes = goalCandidateStypes(s, []);
        expect(stypes.find(item => item.id === 8)?.label).toBe('高速戰艦');
        expect(stypes.find(item => item.id === 9)?.label).toBe('戰艦');
        const ddOnly = goalCandidatesHtml(s, [], '', 2);
        expect(ddOnly).toContain('data-ship="101"');
        expect(ddOnly).toContain('data-ship="102"');
        expect(ddOnly).not.toContain('data-ship="201"');
        expect(ddOnly).not.toContain('data-ship="202"');

        const html = goalsHtml(s, [{ shipId: 101, targetMst: 755 }, { shipId: 102, targetMst: 756 }], null, '', { flow: null, now: Date.UTC(2026, 11, 19) });
        expect(html).toContain('★+4');
        expect(html).toContain('★+8');
        expect(html).toContain('gl-stype');
        expect(html).toContain('gl-totals');
        // C型改二★4 兩件中有一件★6鎖定：數量夠，缺口欄改顯示需解鎖。
        expect(html).toContain(`<span class="gl-lock" title="${t('ov.glLockedTitle')}">${t('ov.glLocked')}</span>`);
    });
});

describe('資料列轉換與庫存來源', () => {
    it('目標與資料列互轉：順序存成 order，讀回時依 order 排並丟棄重複艦', () => {
        const goals = [{ shipId: 5, targetMst: 911 }, { shipId: 7, targetMst: 553 }];
        const rows = goalsToRows(goals);
        expect(rows).toEqual([
            { key: 'remodel:5', kind: 'remodel', order: 0, shipId: 5, targetMst: 911 },
            { key: 'remodel:7', kind: 'remodel', order: 1, shipId: 7, targetMst: 553 },
        ]);
        expect(goalsFromRows([...rows].reverse())).toEqual(goals);
        expect(goalsFromRows([
            { kind: 'remodel', order: 2, shipId: 5, targetMst: 916 }, { kind: 'other', order: 0, shipId: 9, targetMst: 1 },
            { kind: 'remodel', order: 1, shipId: 5, targetMst: 911 },
        ])).toEqual([{ shipId: 5, targetMst: 911 }]);
    });

    it('remodelStockOf 把資材、道具與裝備對到各消耗項；未收到封包維持 null', () => {
        const stock = remodelStockOf({
            materialCount: id => ({ 2: 300000, 3: 250000, 5: 1500, 7: 725, 8: 130 } as Record<number, number>)[id] ?? null,
            useItemCount: id => (id === 58 ? 4 : null),
            slotItemCountByJapaneseName: name => (name === '新型高温高圧缶' ? 6 : null),
        });
        expect(stock).toMatchObject({
            ammo: 300000, steel: 250000, torch: 1500, devmat: 725, screw: 130, blueprint: 4, boiler: 6, report: null,
        });
    });

    it('經驗表與 wikiwiki「経験値」頁抽驗一致', () => {
        expect([SHIP_EXP_TOTAL[50], SHIP_EXP_TOTAL[88], SHIP_EXP_TOTAL[98], SHIP_EXP_TOTAL[99]])
            .toEqual([122500, 509000, 851500, 1000000]);
    });
});
