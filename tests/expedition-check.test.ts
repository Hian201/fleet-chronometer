import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { GameState } from '../utils/state';
import { stateFormatters } from '../utils/state-format';
import { getLang, setLang, t } from '../utils/ui-i18n';

const master = JSON.parse(readFileSync(new URL('../samples/start2-master.json', import.meta.url), 'utf8'));
const masterData = master.api_data ?? master;
const masterShipById = new Map<number, any>(masterData.api_mst_ship.map((s: any) => [s.api_id, s]));

interface ShipSpec {
    mstId: number;
    lv?: number;
    asw?: number;
}

function stateWithDeck(specs: ShipSpec[]) {
    const state = new GameState();
    state.applyEvent('api_start2/getData', masterData);
    const ships = specs.map((spec, idx) => {
        const m = masterShipById.get(spec.mstId)!;
        return {
            api_id: idx + 1,
            api_ship_id: spec.mstId,
            api_lv: spec.lv ?? 90,
            api_nowhp: 40,
            api_maxhp: 40,
            api_cond: 49,
            api_fuel: m.api_fuel_max ?? 50,
            api_bull: m.api_bull_max ?? 50,
            api_slot: [-1, -1, -1, -1],
            api_slot_ex: 0,
            api_karyoku: [120, 0],
            api_taiku: [70, 0],
            api_taisen: [spec.asw ?? 70, 0],
            api_sakuteki: [50, 0],
        };
    });
    const shipIds = ships.map(s => s.api_id);
    while (shipIds.length < 6) shipIds.push(-1);
    state.applyEvent('api_get_member/ship3', {
        api_ship_data: ships,
        api_deck_data: [{ api_id: 1, api_ship: shipIds, api_mission: [0, 0, 0, 0] }],
    });
    return state;
}

describe('護衛空母判定與遠征 43 成功條件', () => {
    it('applyStart2 依輕空母且主檔具基礎對潛值標記 isEscortCarrier', () => {
        const state = new GameState();
        state.applyEvent('api_start2/getData', masterData);
        // 護衛空母：神鷹改二(536)、大鷹改二(529)、瑞鳳改二乙(560)、Gambier Bay(544)、Langley(925)
        for (const id of [536, 529, 560, 544, 925]) {
            expect(state.master.get(id)?.isEscortCarrier, `mst ${id}`).toBe(true);
        }
        // 一般輕空母與非輕空母（即使部分有對潛）：祥鳳改(282)、瑞鳳改二(555)、鈴谷航改二(508)、春日丸(521)、八幡丸(522)、球磨改(215)、狭霧改二(902)、Italia(446)
        for (const id of [282, 555, 508, 521, 522, 215, 902, 446]) {
            expect(state.master.get(id)?.isEscortCarrier, `mst ${id}`).toBeUndefined();
        }
    });

    it('遠征 43 接受使用者實測編成與全部五條護衛分支', ({ onTestFinished }) => {
        const format = vi.spyOn(stateFormatters, 't').mockImplementation(t);
        onTestFinished(() => { format.mockRestore(); setLang('zh-TW'); });
        setLang('zh-TW');

        const cases: [string, ShipSpec[]][] = [
            ['使用者實測同型：神鷹改二旗艦＋輕巡＋戰艦2＋驅逐2', [
                { mstId: 536, lv: 92 }, { mstId: 957, lv: 94 }, { mstId: 446, lv: 98 },
                { mstId: 392, lv: 91 }, { mstId: 902, lv: 96 }, { mstId: 1034, lv: 97 },
            ]],
            ['護衛空母旗艦＋海防2＋自由3', [
                { mstId: 529 }, { mstId: 376 }, { mstId: 377 },
                { mstId: 446 }, { mstId: 392 }, { mstId: 957 },
            ]],
            ['一般輕空母旗艦＋輕巡1＋驅逐4', [
                { mstId: 282 }, { mstId: 215 }, { mstId: 902 },
                { mstId: 1034 }, { mstId: 426 }, { mstId: 426 },
            ]],
            ['一般輕空母旗艦＋輕巡1＋驅逐3＋海防1', [
                { mstId: 555 }, { mstId: 215 }, { mstId: 902 },
                { mstId: 1034 }, { mstId: 426 }, { mstId: 376 },
            ]],
            ['一般輕空母旗艦＋輕巡1＋海防2＋自由2', [
                { mstId: 508 }, { mstId: 215 }, { mstId: 376 },
                { mstId: 377 }, { mstId: 446 }, { mstId: 392 },
            ]],
            ['一般輕空母旗艦＋驅逐1＋海防3＋自由1', [
                { mstId: 282 }, { mstId: 902 }, { mstId: 376 },
                { mstId: 377 }, { mstId: 376 }, { mstId: 446 },
            ]],
            ['一般輕空母旗艦＋練巡1＋海防2＋自由2', [
                { mstId: 282 }, { mstId: 343 }, { mstId: 376 },
                { mstId: 377 }, { mstId: 446 }, { mstId: 392 },
            ]],
            ['一般輕空母旗艦＋僚艦護衛空母1＋驅逐2＋自由2', [
                { mstId: 282 }, { mstId: 560 }, { mstId: 902 },
                { mstId: 1034 }, { mstId: 446 }, { mstId: 392 },
            ]],
        ];

        for (const [name, specs] of cases) {
            const state = stateWithDeck(specs);
            const res = state.expedCheck(0, 43);
            expect(res.known, name).toBe(true);
            expect(res.rows.every(r => r.ok === true), `${name}: ${JSON.stringify(res.rows.filter(r => !r.ok))}`).toBe(true);
        }
    });

    it('遠征 43 擋下驅逐1+海防1混編、非護衛空母及錯置旗艦', ({ onTestFinished }) => {
        const format = vi.spyOn(stateFormatters, 't').mockImplementation(t);
        onTestFinished(() => { format.mockRestore(); setLang('zh-TW'); });
        setLang('zh-TW');

        const escortRowOf = (specs: ShipSpec[]) =>
            stateWithDeck(specs).expedCheck(0, 43).rows.find(r => r.label === t('exped.reqEscortFleetDD4'));

        // 護衛空母旗艦＋驅逐1＋海防1＋自由3（混編不成立）
        expect(escortRowOf([
            { mstId: 536 }, { mstId: 902 }, { mstId: 376 },
            { mstId: 446 }, { mstId: 392 }, { mstId: 446 },
        ])?.ok).toBe(false);

        // 一般輕空母即使實例帶裝備對潛值也不算護衛空母；輕巡1＋驅逐2＋戰艦2不達驅逐+海防4
        expect(escortRowOf([
            { mstId: 282, asw: 25 }, { mstId: 215 }, { mstId: 902 },
            { mstId: 1034 }, { mstId: 446 }, { mstId: 392 },
        ])?.ok).toBe(false);

        // 鈴谷航改二(508)、春日丸(521)非護衛空母，配驅逐2＋自由3不成立
        expect(escortRowOf([
            { mstId: 508 }, { mstId: 902 }, { mstId: 1034 },
            { mstId: 446 }, { mstId: 392 }, { mstId: 957 },
        ])?.ok).toBe(false);
        expect(escortRowOf([
            { mstId: 521 }, { mstId: 902 }, { mstId: 1034 },
            { mstId: 446 }, { mstId: 392 }, { mstId: 957 },
        ])?.ok).toBe(false);

        // 輕巡旗艦＋僚艦護衛空母1＋驅逐2＋自由2：護衛編成成立，但旗艦艦種列不成立
        const wrongFlagshipRows = stateWithDeck([
            { mstId: 957 }, { mstId: 536 }, { mstId: 902 },
            { mstId: 1034 }, { mstId: 446 }, { mstId: 392 },
        ]).expedCheck(0, 43).rows;
        expect(wrongFlagshipRows.find(r => r.label === t('exped.reqEscortFleetDD4'))?.ok).toBe(true);
        expect(wrongFlagshipRows.find(r => r.label.startsWith('旗艦 ') && r.label !== t('exped.reqFlagshipNotTaiha'))?.ok).toBe(false);
    });

    it('三語環境的遠征 43 條件與提示文案皆存在', () => {
        const prev = getLang();
        try {
            for (const lang of ['zh-TW', 'ja', 'en'] as const) {
                setLang(lang);
                expect(t('exped.reqEscortFleetDD4')).not.toBe('exped.reqEscortFleetDD4');
                expect(t('exped.reqEscortFleetDD4Note')).not.toBe('exped.reqEscortFleetDD4Note');
            }
        } finally {
            setLang(prev);
        }
    });
});
