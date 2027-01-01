// 本機條件（utils/quest-goal-local.ts）的套用順序與來源比對（utils/quest-goal-compare.ts）。
import { describe, expect, it } from 'vitest';
import { QUEST_GOAL_LOCAL } from '../utils/quest-goal-local';
import { fleetReason, GOAL_FILTER_KEYS, judgeBattleGoals, judgePracticeGoals, localQuestGoalDef, parseGoalDef, questDay, questGoalDef, questGoalFor, type FleetFacts } from '../utils/quest-goals';
import { COMPARED_FIELDS, compareGoalDefs } from '../utils/quest-goal-compare';

describe('本機條件的套用順序', () => {
    it('本機條件的標題與即時標題相同時優先採用', () => {
        const title = QUEST_GOAL_LOCAL[1047].title;
        expect(questGoalFor(1047, title)).toBe(localQuestGoalDef(1047));
    });

    it('即時標題與本機條件不同（編號被重用）時不採用本機條件；也與目錄不同時不採用任何舊條件', () => {
        expect(questGoalFor(1047, '（新）別の任務')).toBeNull();
    });

    it('沒有本機條件時採用來源條件表；即時標題與目錄不同時不採用', () => {
        expect(questGoalFor(226, '南西諸島海域の制海権を握れ！')).toBe(questGoalDef(226));
        expect(questGoalFor(226, '（新）別の任務')).toBeNull();
    });

    it('本機條件每筆都能解析且為支援的格式，並記錄依據與日期', () => {
        for (const [no, local] of Object.entries(QUEST_GOAL_LOCAL)) {
            expect(localQuestGoalDef(Number(no))?.supported).toBe(true);
            expect(local.basis.length).toBeGreaterThan(0);
            expect(local.written).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
    });
});

describe('compareGoalDefs', () => {
    const base = {
        fuzzy: true,
        'battle_boss_win_rank_s@54': { maparea: [54], flagshipId: [1034], escortshipIdAll: [[[69, 124], 2]], required: 2, init: 0 },
        'battle_boss_win_rank_s@56Z': { maparea: [56], mapcell: [43], required: 2, init: 0 },
    };

    it('範例 1047 與固定版本的來源一致', () => {
        expect(compareGoalDefs(localQuestGoalDef(1047)!, questGoalDef(1047)).status).toBe('same');
    });

    it('子目標標籤與陣列順序不同不算差異', () => {
        const reordered = {
            fuzzy: true,
            'battle_boss_win_rank_s@56': { maparea: [56], mapcell: [43], required: 2, init: 0 },
            'battle_boss_win_rank_s@54': { maparea: [54], flagshipId: [1034], escortshipIdAll: [[[124, 69], 2]], required: 2, init: 0 },
        };
        expect(compareGoalDefs(parseGoalDef(1, base), parseGoalDef(1, reordered)).status).toBe('same');
    });

    it('列出次數、編成與節點的差異', () => {
        const changed = {
            fuzzy: true,
            'battle_boss_win_rank_s@54': { maparea: [54], flagshipId: [1034], escortshipIdAll: [[[69, 124, 70], 2]], required: 1, init: 0 },
            'battle_boss_win_rank_s@56': { maparea: [56], mapcell: [41], required: 2, init: 0 },
        };
        const result = compareGoalDefs(parseGoalDef(1, base), parseGoalDef(1, changed));
        expect(result.status).toBe('different');
        expect(result.diffs.map(diff => diff.field).sort()).toEqual(['escortshipIdAll', 'mapcell', 'required']);
    });

    it('來源未收錄與子目標數不同', () => {
        expect(compareGoalDefs(parseGoalDef(1, base), null).status).toBe('sourceMissing');
        const fewer = { fuzzy: true, 'battle_boss_win_rank_s@54': base['battle_boss_win_rank_s@54'] };
        expect(compareGoalDefs(parseGoalDef(1, base), parseGoalDef(1, fewer))).toMatchObject({ status: 'different', countMismatch: true });
    });

    it('比對欄位涵蓋解析器接受的全部篩選欄位與核心欄位', () => {
        for (const field of ['event', 'required', 'init', ...GOAL_FILTER_KEYS]) {
            expect(COMPARED_FIELDS).toContain(field);
        }
    });

    it('1103 本機限定指定魚雷與來源魚雷類別必須判為有差異，不可建議刪除覆寫', () => {
        const result = compareGoalDefs(localQuestGoalDef(1103)!, questGoalDef(1103));
        expect(result.status).toBe('different');
        expect(result.diffs.map(diff => diff.field).sort()).toEqual(['slotitemId', 'slotitemType2']);
    });

    it('來源含不支援篩選欄位時不可判為一致，列為待查證', () => {
        const local = parseGoalDef(1, { battle_win: { required: 1, init: 0 } });
        const source = parseGoalDef(1, { battle_win: { required: 1, init: 0, unknownFutureFilter: true } });
        expect(source.supported).toBe(false);
        expect(compareGoalDefs(local, source)).toMatchObject({
            status: 'unsupported',
            unsupported: { local: false, source: true },
        });
    });

    it('同類事件多子目標（廢棄不同裝備）交換順序仍一致，改裝備、次數或重複筆數時報差異', () => {
        const a = parseGoalDef(1, {
            fuzzy: true,
            'destory_item@a': { slotitemId: [125], required: 3, init: 0 },
            'destory_item@b': { slotitemType2: [6], required: 2, init: 0 },
        });
        const swapped = parseGoalDef(1, {
            fuzzy: true,
            'destory_item@x': { slotitemType2: [6], required: 2, init: 0 },
            'destory_item@y': { slotitemId: [125], required: 3, init: 0 },
        });
        expect(compareGoalDefs(a, swapped).status).toBe('same');

        const changedGear = parseGoalDef(1, {
            fuzzy: true,
            'destory_item@x': { slotitemType2: [6], required: 2, init: 0 },
            'destory_item@y': { slotitemId: [126], required: 3, init: 0 },
        });
        expect(compareGoalDefs(a, changedGear)).toMatchObject({
            status: 'different',
            diffs: [{ field: 'slotitemId', local: [125], source: [126] }],
        });

        const dupA = parseGoalDef(1, {
            fuzzy: true,
            'destory_item@1': { slotitemId: [125], required: 3, init: 0 },
            'destory_item@2': { slotitemId: [125], required: 3, init: 0 },
        });
        const dupB = parseGoalDef(1, {
            fuzzy: true,
            'destory_item@1': { slotitemId: [125], required: 3, init: 0 },
            'destory_item@2': { slotitemId: [126], required: 3, init: 0 },
        });
        expect(compareGoalDefs(dupA, dupB).status).toBe('different');
    });
});

describe('已查證的換日與指定艦資料修正', () => {
    const fleetOf = (ids: number[], stypes: number[] = []): FleetFacts => ({
        countsAs: ids.map(id => [id]),
        stype: ids.map((_, i) => stypes[i] ?? 2),
        ctype: ids.map(() => 0),
    });

    it('21 筆「本日中」定期演習與季節大演習 314／315／326 均設為每日歸零', () => {
        const dailyResetIds = [
            318, 330, 337, 339, 342,
            345, 346, 348, 350, 353, 354, 355, 356, 357, 362, 368, 371, 372, 373, 375, 377,
        ];
        for (const no of dailyResetIds) {
            expect(questGoalFor(no, undefined)?.resetInterval, `quest ${no}`).toBe(1);
        }
        for (const no of [314, 315, 326]) {
            const def = questGoalFor(no, undefined)!;
            expect(def.resetInterval).toBe(1);
            expect(def.subgoals).toHaveLength(1);
            expect(def.subgoals[0]).toMatchObject({ event: 'practice_win', required: 8 });
        }
    });

    it('14 筆指定艦全員到齊任務拒絕以重複艦頂替缺席指定艦，1047 仍保留任選 N 艘', () => {
        const cases: Array<{ no: number; all: number[]; dup: number[]; stypes?: number[] }> = [
            { no: 249, all: [62, 63, 65], dup: [62, 62, 63] },
            { no: 337, all: [48, 49, 17, 18], dup: [48, 48, 49, 17] },
            { no: 339, all: [12, 486, 13, 14], dup: [12, 12, 486, 13] },
            { no: 346, all: [542, 563, 564, 648], dup: [542, 542, 563, 564] },
            { no: 350, all: [93, 94, 15, 16], dup: [93, 93, 94, 15] },
            { no: 356, all: [195, 627, 666, 647], dup: [195, 195, 627, 666] },
            { no: 357, all: [131, 143, 50, 1, 2], dup: [131, 131, 50, 1, 2], stypes: [9, 9, 3, 2, 2] },
            { no: 362, all: [9, 10, 32, 11], dup: [9, 9, 10, 32] },
            { no: 375, all: [86, 85, 50, 1, 2], dup: [86, 86, 50, 1, 2], stypes: [8, 8, 3, 2, 2] },
            { no: 904, all: [195, 627], dup: [195, 195] },
            { no: 975, all: [195, 627, 666, 647], dup: [195, 195, 627, 666] },
            { no: 1005, all: [230, 232, 231, 233], dup: [230, 230, 232, 231] },
            { no: 1018, all: [86, 85, 1, 2], dup: [86, 86, 1, 2], stypes: [8, 8, 2, 2] },
            { no: 1050, all: [119, 118, 1, 2], dup: [119, 119, 1, 2], stypes: [4, 4, 2, 2] },
        ];
        for (const item of cases) {
            const sub = questGoalFor(item.no, undefined)!.subgoals[0];
            expect(fleetReason(sub, fleetOf(item.all, item.stypes)), `quest ${item.no} all`).toBeNull();
            expect(fleetReason(sub, fleetOf(item.dup, item.stypes)), `quest ${item.no} dup`).toBe('escort');
        }
        // 1047「從 7 艘名單任選 2 艘」維持原本計數方式。
        const sub1047 = questGoalFor(1047, undefined)!.subgoals[0];
        expect(fleetReason(sub1047, fleetOf([1034, 69, 69]))).toBeNull();
    });

    it('B138（237）多分支編成比對：交換方案順序視為一致，方案內有差異或未知欄位不建議回收', () => {
        expect(compareGoalDefs(localQuestGoalDef(237)!, questGoalDef(237)).status).toBe('different');
        const a = parseGoalDef(237, {
            battle_boss_win_rank_s: {
                maparea: [21],
                escortshipIdAll: [[[65], 1], [[471], 1]],
                fleetAny: [
                    { fleetExact: 5, escortshiptype: [[[5, 6], 2], [[2], 3]] },
                    { fleetExact: 6, escortshiptype: [[[2], 5]] },
                ],
                required: 1, init: 0,
            },
        });
        const swappedBranches = parseGoalDef(237, {
            battle_boss_win_rank_s: {
                maparea: [21],
                escortshipIdAll: [[[471], 1], [[65], 1]],
                fleetAny: [
                    { fleetExact: 6, escortshiptype: [[[2], 5]] },
                    { fleetExact: 5, escortshiptype: [[[2], 3], [[6, 5], 2]] },
                ],
                required: 1, init: 0,
            },
        });
        expect(compareGoalDefs(a, swappedBranches).status).toBe('same');
        const badBranch = parseGoalDef(237, {
            battle_boss_win_rank_s: {
                maparea: [21],
                fleetAny: [{ fleetExact: 5, unknownKey: 1 }],
                required: 1, init: 0,
            },
        });
        expect(badBranch.supported).toBe(false);
        expect(compareGoalDefs(a, badBranch).status).toBe('unsupported');
    });
});

describe('2026 年末年始任務本機條件', () => {
    const fleetOf = (entries: Array<[id: number, stype: number]>, countsAs?: number[][]): FleetFacts => ({
        countsAs: countsAs ?? entries.map(([id]) => [id]),
        stype: entries.map(([, stype]) => stype),
        ctype: entries.map(() => 0),
    });
    const ships = (stype: number, count: number): Array<[number, number]> => Array.from({ length: count }, (_, i) => [9000 + i, stype]);

    it('#361：第一艦隊 A 勝計入；輕空母級（含秋津丸／山汐丸／熊野丸）1＋驅逐 4 或海防艦 2；每日 05:00 JST 歸零', () => {
        const def = localQuestGoalDef(361)!;
        expect(def.resetInterval).toBe(1);
        expect(def.subgoals).toHaveLength(1);
        expect(def.subgoals[0]).toMatchObject({ event: 'practice_win_a', required: 4 });
        const cvl = fleetOf([[1, 7], ...ships(2, 4)]);
        const escorts = fleetOf([[1, 9], ...ships(1, 2)]);
        const akitsu = fleetOf([[161, 17], ...ships(2, 4)]);
        const yamashioKai = fleetOf([[717, 22], ...ships(2, 4)], [[717, 900], ...ships(2, 4).map(([id]) => [id])]);
        const kumanoMaru = fleetOf([[943, 17], ...ships(2, 4)]);
        const counted = (rank: string, fleet: FleetFacts, deck = 1) => judgePracticeGoals(def, [0], rank, { ...fleet, deck })?.counted;
        expect(counted('A', cvl)).toEqual([0]);
        expect(counted('S', escorts)).toEqual([0]);
        expect(counted('A', akitsu)).toEqual([0]);
        expect(counted('A', yamashioKai)).toEqual([0]);
        expect(counted('A', kumanoMaru)).toEqual([0]);
        expect(counted('B', cvl)).toEqual([]);
        expect(counted('A', cvl, 2)).toEqual([]);
        expect(counted('A', fleetOf([[1, 7], ...ships(2, 3)]))).toEqual([]);
        expect(counted('A', fleetOf(ships(2, 5)))).toEqual([]);
        expect(counted('A', fleetOf([[1, 7], ...ships(1, 1)]))).toEqual([]);
    });

    it('#1024：旗艦曙＋驅逐 3 或旗艦對馬＋海防艦 2（不可交叉）；四海域 Boss S 勝各自累計', () => {
        const def = localQuestGoalDef(1024)!;
        const judge = (maparea: number, fleet: FleetFacts, rank = 'S', boss = true) =>
            judgeBattleGoals(def, [0, 0, 0, 0], { maparea, mapcell: 1, boss, rank, fleet })?.counted;
        const akebono = fleetOf([[15, 2], ...ships(2, 2)]);
        [13, 15, 21, 31].forEach((area, index) => expect(judge(area, akebono)).toEqual([index]));
        expect(judge(13, fleetOf([[540, 1], ...ships(1, 1)]))).toEqual([0]);
        // 不可交叉組合：曙＋海防 2／3、對馬＋驅逐 3 皆不計
        expect(judge(15, fleetOf([[15, 2], ...ships(1, 2)]))).toEqual([]);
        expect(judge(15, fleetOf([[15, 2], ...ships(1, 3)]))).toEqual([]);
        expect(judge(13, fleetOf([[540, 1], ...ships(2, 3)]))).toEqual([]);
        expect(judge(13, akebono, 'A')).toEqual([]);
        expect(judge(13, akebono, 'S', false)).toEqual([]);
        expect(judge(14, akebono)).toBeUndefined();
        expect(judge(13, fleetOf([[15, 2], ...ships(2, 1)]))).toEqual([]);
        expect(judge(13, fleetOf([[540, 1], ...ships(2, 2)]))).toEqual([]);
        expect(judge(13, fleetOf([[1, 2], [15, 2], ...ships(2, 1)]))).toEqual([]);
    });
});

describe('2027 新春任務本機條件', () => {
    const fleet = (stypes: number[], over: Partial<FleetFacts> & { flagship?: number[] } = {}): FleetFacts => {
        const { flagship, ...rest } = over;
        return { countsAs: stypes.map((_, i) => i === 0 && flagship ? flagship : [900 + i]), stype: stypes, ctype: stypes.map(() => 0), soku: stypes.map(() => 10), ...rest };
    };
    const judge = (no: number, maparea: number, facts: FleetFacts, rank = 'S', mapcell = 1) => {
        const def = localQuestGoalDef(no)!;
        return judgeBattleGoals(def, def.subgoals.map(() => 0), { maparea, mapcell, boss: true, rank, fleet: facts });
    };

    it('#801：三海域王點 A 勝以上各 2 次；隨伴驅逐 3 不含旗艦，或海防艦 2', () => {
        const def = localQuestGoalDef(801)!;
        expect(def.subgoals.map(sub => [sub.event, sub.maparea, sub.required])).toEqual([12, 13, 15].map(area => ['battle_boss_win_rank_a', [area], 2]));
        const shimakaze = { flagship: [50] };
        [12, 13, 15].forEach((area, index) => expect(judge(801, area, fleet([2, 2, 2, 2], shimakaze), 'A')?.counted).toEqual([index]));
        expect(judge(801, 12, fleet([2, 2, 2], shimakaze))).toEqual({ counted: [], reason: 'escort' });
        expect(judge(801, 12, fleet([3, 1, 1], { flagship: [662, 306, 138] }))?.counted).toEqual([0]);
        expect(judge(801, 12, fleet([2, 1, 1], { flagship: [1040, 1035, 426, 201, 9] }))?.counted).toEqual([0]);
        expect(judge(801, 12, fleet([2, 1, 1], { flagship: [426, 201, 9] }))?.reason).toBe('flagship');
        expect(judge(801, 12, fleet([2, 2, 2, 2], shimakaze), 'B')?.reason).toBe('rank');
    });

    it('#802：巡洋艦 3 隻含旗艦、驅逐 2；四海域王點 S 勝，A 勝不計', () => {
        [14, 21, 22, 23].forEach((area, index) => expect(judge(802, area, fleet([21, 4, 6, 2, 2]))?.counted).toEqual([index]));
        expect(judge(802, 22, fleet([5, 3, 3, 2, 2]), 'A')?.reason).toBe('rank');
        expect(judge(802, 14, fleet([2, 3, 3, 3, 2]))?.reason).toBe('flagship');
        expect(judge(802, 14, fleet([3, 3, 2, 2]))?.reason).toBe('escort');
    });

    it('#803：輕空母旗艦、巡洋艦 1、驅逐 2，全艦高速；航速不可考時不計入', () => {
        const ok = [7, 3, 2, 2, 11];
        [31, 33, 34, 35].forEach((area, index) => expect(judge(803, area, fleet(ok))?.counted).toEqual([index]));
        expect(judge(803, 31, fleet(ok, { soku: [10, 10, 10, 10, 5] }))).toEqual({ counted: [], reason: 'slow' });
        expect(judge(803, 31, fleet(ok, { soku: [15, 20, 10, 10, 10] }))?.counted).toEqual([0]);
        expect(judge(803, 31, fleet(ok, { soku: null }))).toEqual({ counted: [], reason: 'fleetUnknown' });
        expect(judge(803, 31, fleet([7, 2, 2, 2]))?.reason).toBe('escort');
    });

    it('#804：航戰旗艦、第二艦航戰或輕空母；7-2 只算第二王點', () => {
        const ok = fleet([10, 2, 7]);
        expect(judge(804, 25, ok)?.reason).toBe('escort');
        for (const second of [7, 10]) expect(judge(804, 25, fleet([10, second, 2]))?.counted).toEqual([0]);
        expect(judge(804, 25, fleet([7, 10]))?.reason).toBe('flagship');
        expect(judge(804, 72, fleet([10, 10]), 'S', 7)?.reason).toBe('node');
        expect(judge(804, 72, fleet([10, 10]), 'S', 15)?.counted).toEqual([3]);
    });

    it('#378：潛水母艦旗艦，與潛水艦合計 3 隻且潛水艦至少 1；A 勝 5 次、每日歸零', () => {
        const def = localQuestGoalDef(378)!;
        expect(def.resetInterval).toBe(1);
        expect(def.subgoals[0]).toMatchObject({ event: 'practice_win_a', required: 5 });
        const counted = (stypes: number[], rank = 'A') => judgePracticeGoals(def, [0], rank, fleet(stypes))?.counted;
        expect(counted([20, 20, 14, 2])).toEqual([0]);
        expect(counted([20, 13, 13])).toEqual([0]);
        expect(counted([20, 20, 20])).toEqual([]);
        expect(counted([20, 13, 2])).toEqual([]);
        expect(counted([13, 20, 13])).toEqual([]);
        expect(counted([20, 13, 13], 'B')).toEqual([]);
    });
});

describe('2026-12-18 冬季演習本機條件與 Xmas／時津風改二任務來源條件', () => {
    const fleetOf = (ids: number[], countsAs?: number[][]): FleetFacts => ({
        countsAs: countsAs ?? ids.map(id => [id]),
        stype: ids.map(() => 2),
        ctype: ids.map(() => 0),
    });

    it('#314 冬季大演習：B 勝計入、C 敗不計、05:00 JST 換日', () => {
        const def = localQuestGoalDef(314)!;
        expect(def.resetInterval).toBe(1);
        expect(judgePracticeGoals(def, [0], 'B', fleetOf([1]))?.counted).toEqual([0]);
        expect(judgePracticeGoals(def, [0], 'C', fleetOf([1]))?.counted).toEqual([]);
        expect(questDay(Date.parse('2026-12-19T04:59:59+09:00')))
            .not.toBe(questDay(Date.parse('2026-12-19T05:00:00+09:00')));
    });

    it('#962：不限旗艦、名單 ≥ 4 艘；Boss A 勝計入、非 Boss A 勝與 Boss B 勝不計，1-2／1-3 各自累計', () => {
        const def = questGoalDef(962)!;
        const ok = fleetOf([1, 455, 17, 456, 190]);
        const short = fleetOf([455, 17, 456]);
        expect(judgeBattleGoals(def, [0, 0], { maparea: 12, mapcell: 1, boss: true, rank: 'A', fleet: ok })?.counted).toEqual([0]);
        expect(judgeBattleGoals(def, [0, 0], { maparea: 13, mapcell: 1, boss: true, rank: 'A', fleet: ok })?.counted).toEqual([1]);
        expect(judgeBattleGoals(def, [0, 0], { maparea: 12, mapcell: 1, boss: true, rank: 'A', fleet: short })?.counted).toEqual([]);
        expect(judgeBattleGoals(def, [0, 0], { maparea: 12, mapcell: 1, boss: false, rank: 'A', fleet: ok })?.counted).toEqual([]);
        expect(judgeBattleGoals(def, [0, 0], { maparea: 12, mapcell: 1, boss: true, rank: 'B', fleet: ok })?.counted).toEqual([]);
    });

    it('#963／#964／#965：旗艦須在名單內且總數足夠；非 Boss S 勝與 Boss A 勝不計', () => {
        // #963：矢矧改二乙(668) 透過改造鏈符合 663；未改(138/71) 不計；旗艦不符或數量不足皆不計
        const d963 = questGoalDef(963)!;
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([668, 188], [[668, 663], [188]]) })?.counted).toEqual([0]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 23, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([124, 125]) })?.counted).toEqual([1]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 24, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([124, 125]) })?.counted).toEqual([2]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1, 124, 125]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([124, 1]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([138, 71]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: false, rank: 'S', fleet: fleetOf([124, 125]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d963, [0, 0, 0], { maparea: 22, mapcell: 1, boss: true, rank: 'A', fleet: fleetOf([124, 125]) })?.counted).toEqual([]);

        // #964：含丁型海防艦(637/638/898)
        const d964 = questGoalDef(964)!;
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 15, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([637, 898]) })?.counted).toEqual([0]);
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 21, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([998, 638]) })?.counted).toEqual([1]);
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 15, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1, 637, 638]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 15, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([998, 1]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 15, mapcell: 1, boss: false, rank: 'S', fleet: fleetOf([998, 638]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d964, [0, 0], { maparea: 15, mapcell: 1, boss: true, rank: 'A', fleet: fleetOf([998, 638]) })?.counted).toEqual([]);

        // #965：旗艦含至少 3 艘
        const d965 = questGoalDef(965)!;
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 25, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1055, 931, 925]) })?.counted).toEqual([0]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 35, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1055, 931, 925]) })?.counted).toEqual([1]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 45, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1055, 931, 925]) })?.counted).toEqual([2]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 25, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1, 1055, 931, 925]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 25, mapcell: 1, boss: true, rank: 'S', fleet: fleetOf([1055, 931, 1]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 25, mapcell: 1, boss: false, rank: 'S', fleet: fleetOf([1055, 931, 925]) })?.counted).toEqual([]);
        expect(judgeBattleGoals(d965, [0, 0, 0], { maparea: 25, mapcell: 1, boss: true, rank: 'A', fleet: fleetOf([1055, 931, 925]) })?.counted).toEqual([]);
    });

    it('#1054：旗艦時津風改二(980)、二番艦天津風改二(951)或雪風改二(656)，移至三號位不計；五海域各自累計', () => {
        const def = questGoalFor(1054, '改装駆逐艦「時津風改二」、前線展開せよ！')!;
        const ok1 = fleetOf([980, 951, 1]);
        const ok2 = fleetOf([980, 656, 1]);
        const slot3 = fleetOf([980, 1, 951]);
        const areas = [14, 25, 53, 54, 74];
        areas.forEach((maparea, idx) => {
            expect(judgeBattleGoals(def, [0, 0, 0, 0, 0], { maparea, mapcell: 1, boss: true, rank: 'S', fleet: ok1 })?.counted).toEqual([idx]);
            expect(judgeBattleGoals(def, [0, 0, 0, 0, 0], { maparea, mapcell: 1, boss: true, rank: 'S', fleet: ok2 })?.counted).toEqual([idx]);
        });
        expect(judgeBattleGoals(def, [0, 0, 0, 0, 0], { maparea: 14, mapcell: 1, boss: true, rank: 'S', fleet: slot3 })?.counted).toEqual([]);
        expect(judgeBattleGoals(def, [0, 0, 0, 0, 0], { maparea: 14, mapcell: 1, boss: false, rank: 'S', fleet: ok1 })?.counted).toEqual([]);
        expect(judgeBattleGoals(def, [0, 0, 0, 0, 0], { maparea: 14, mapcell: 1, boss: true, rank: 'A', fleet: ok1 })?.counted).toEqual([]);
    });
});
