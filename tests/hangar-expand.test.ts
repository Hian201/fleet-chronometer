// 格納庫增設（api_onslot_max／api_req_kaisou/hangar_expand）狀態與面板 hover 顯示測試。
import { describe, expect, it } from 'vitest';
import { GameState, type GearView } from '../utils/state';
import { blankChip, gearChip, slotCountTitle, slotExtraNote } from '../entrypoints/panel/gear-chips';
import { setLang } from '../utils/ui-i18n';

const ISE_K2 = 553;
const FIGHTER = 22; // 烈風（艦戰，cat 'f'）
const RADAR = 28;   // 22号対水上電探（非艦載機）

function createState(onslot: number[], onslotMax?: number[]) {
    const state = new GameState();
    state.applyEvent('api_start2/getData', {
        api_mst_stype: [{ api_id: 10, api_name: '航空戦艦' }],
        api_mst_ship: [
            {
                api_id: ISE_K2, api_name: '伊勢改二', api_stype: 10, api_ctype: 2,
                api_slot_num: 5, api_maxeq: [2, 2, 22, 18, 0],
                api_fuel_max: 115, api_bull_max: 155,
            },
        ],
        api_mst_slotitem: [
            { api_id: FIGHTER, api_name: '烈風', api_type: [3, 5, 6, 6, 6] },
            { api_id: RADAR, api_name: '22号対水上電探', api_type: [5, 8, 12, 11, 0] },
        ],
    });
    state.applyEvent('api_get_member/require_info', {
        api_slot_item: [
            { api_id: 1001, api_slotitem_id: FIGHTER, api_level: 0, api_alv: 7 },
            { api_id: 1002, api_slotitem_id: RADAR, api_level: 0, api_alv: 0 },
        ],
        api_useitem: [{ api_id: 105, api_count: 10 }],
    });
    state.applyEvent('api_port/port', {
        api_material: [
            { api_id: 1, api_value: 1000 }, { api_id: 2, api_value: 1000 },
            { api_id: 3, api_value: 1000 }, { api_id: 4, api_value: 1000 },
            { api_id: 5, api_value: 50 }, { api_id: 6, api_value: 50 },
            { api_id: 7, api_value: 50 }, { api_id: 8, api_value: 50 },
        ],
        api_ship: [{
            api_id: 501, api_ship_id: ISE_K2, api_lv: 99,
            api_nowhp: 80, api_maxhp: 80, api_cond: 49,
            api_fuel: 115, api_bull: 155, api_ndock_time: 0,
            api_slot: [1001, 1002, -1, -1, -1],
            api_slot_ex: 0,
            api_onslot: onslot,
            ...(onslotMax ? { api_onslot_max: onslotMax } : {}),
        }],
        api_deck_port: [{ api_id: 1, api_name: '第一艦隊', api_ship: [501, -1, -1, -1, -1, -1] }],
        api_ndock: [],
    });
    return state;
}

describe('api_onslot_max 滿載容量與戰損判定', () => {
    it('讀取增設後容量並計算增設量；count 介於主檔與增設上限之間判定為 hit 戰損', () => {
        const state = createState([19, 2, 22, 22, 0], [22, 2, 25, 22, 0]);
        // 把烈風換成第 4 格的機數情境：直接用第 1 格 mstMax=2, onslotMax=22, onslot=19
        const ship = state.fleets()[0].ships[0];
        expect(ship.slotCapacity).toEqual([22, 2, 25, 22, 0]);
        expect(ship.slotCapacityPlus).toEqual([20, undefined, 3, 4, undefined]);
        expect(ship.gears[0]).toMatchObject({ count: 19, countMax: 22, countPlus: 20 });
        expect(gearChip(ship.gears[0]!)).toContain('class="oc hit"');
    });

    it('mstMax 為 0 或 api_onslot_max 小於 mstMax 時退回主檔 maxeq 且不帶 plus', () => {
        const state = createState([2, 2, 10, 18, 0], [1, 2, 22, 18, 3]);
        const ship = state.fleets()[0].ships[0];
        expect(ship.slotCapacity).toEqual([2, 2, 22, 18, 0]);
        expect(ship.slotCapacityPlus).toBeUndefined();
        expect(ship.gears[0]).toMatchObject({ count: 2, countMax: 2 });
        expect(ship.gears[0]?.countPlus).toBeUndefined();
    });
});

describe('api_req_kaisou/hangar_expand 與槽位交換', () => {
    it('hangar_expand 即時更新 api_onslot_max 且不手動扣減 useitem 105 或高速建造材', () => {
        const state = createState([2, 2, 22, 18, 0], [2, 2, 22, 18, 0]);
        state.applyEvent('api_req_kaisou/hangar_expand', { api_onslot_max: [2, 2, 25, 20, 0] }, { api_ship_id: '501', api_slot_pos: '2' });
        const ship = state.fleets()[0].ships[0];
        expect(ship.slotCapacity).toEqual([2, 2, 25, 20, 0]);
        expect(ship.slotCapacityPlus).toEqual([undefined, undefined, 3, 2, undefined]);
        expect(state.useItemCount(105)).toBe(10);
        expect(state.materialCount(5)).toBe(50);

        // 畸形封包（負值、空陣列、截短陣列）不得覆寫既有值
        state.applyEvent('api_req_kaisou/hangar_expand', { api_onslot_max: [2, -1, 25, 20, 0] }, { api_ship_id: '501', api_slot_pos: '2' });
        state.applyEvent('api_req_kaisou/hangar_expand', { api_onslot_max: [] }, { api_ship_id: '501', api_slot_pos: '2' });
        state.applyEvent('api_req_kaisou/hangar_expand', { api_onslot_max: [2, 2] }, { api_ship_id: '501', api_slot_pos: '2' });
        expect(state.fleets()[0].ships[0].slotCapacity).toEqual([2, 2, 25, 20, 0]);
    });

    it('同艦換位（slotset）交換裝備與 api_onslot，但不交換 api_onslot_max', () => {
        const state = createState([2, 1, 22, 18, 0], [3, 2, 25, 18, 0]);
        state.applyEvent('api_req_kaisou/slotset', {}, { api_id: '501', api_slot_idx: '1', api_item_id: '1001' });
        const ship = state.fleets()[0].ships[0];
        expect(ship.gears[0]?.mst).toBe(RADAR);
        expect(ship.gears[1]?.mst).toBe(FIGHTER);
        expect(ship.slotCapacity).toEqual([3, 2, 25, 18, 0]);
        expect(ship.slotCapacityPlus).toEqual([1, undefined, 3, undefined, undefined]);
        expect(ship.gears[1]).toMatchObject({ count: 2, countMax: 2 });
        expect(ship.gears[1]?.countPlus).toBeUndefined();
    });
});

describe('格納庫增設三語 hover 顯示', () => {
    const plane: GearView = {
        mst: FIGHTER, name: '烈風', short: '艦戰', cat: 'f', type: 6, asw: 0, icon: 6, level: 0, alv: 7,
        count: 22, countMax: 22, countPlus: 4,
    };

    it('裝飛機時只顯示 [now/max (+N)] 不重複；空槽／非飛機裝備顯示格納庫增設與單格限制並存', () => {
        setLang('zh-TW');
        expect(slotCountTitle(plane)).toBe(' [22/22 (+4)]');
        expect(slotCountTitle({ ...plane, count: 19, countEst: true })).toBe(' [19/22 (+4)]（推估）');
        expect(slotExtraNote(ISE_K2, 2, 4, true)).toBe('此格不可裝備：主砲');
        expect(slotExtraNote(ISE_K2, 2, 4, false)).toBe('格納庫增設 +4\n此格不可裝備：主砲');
        expect(blankChip('chip-empty', false, 25, slotExtraNote(ISE_K2, 2, 3, false)))
            .toContain('title="格納庫增設 +3\n此格不可裝備：主砲"');

        setLang('ja');
        expect(slotExtraNote(ISE_K2, 2, 3, false)).toBe('格納庫増設 +3\nこのスロットは装備不可：主砲');

        setLang('en');
        expect(slotExtraNote(ISE_K2, 2, 3, false)).toBe('Hangar expansion +3\nCannot equip in this slot: main guns');
    });
});
