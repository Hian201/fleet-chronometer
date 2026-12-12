// 改修配方資料（utils/akashi-cost-data.ts）。只斷言已提交的產生物，不讀快取、不連網；
// 預期值取自 wikiwiki 改修表 2026-11-24 的快照，來源更新時隨產生物一併檢閱。
// 艦／裝備／道具 id 為 start2 master id 與 utils/item-catalog.ts 的識別碼，各處以註解標明名稱。
import { describe, expect, it } from 'vitest';
import { AKASHI_COST_BLOCKS, AKASHI_COST_SOURCE, type AkashiCostBlock } from '../utils/akashi-cost-data';

const blocksOf = (gear: number): readonly AkashiCostBlock[] => AKASHI_COST_BLOCKS.filter(b => b.gear === gear);

// 裝備：8 41cm連装砲、9 46cm三連装砲、276 46cm三連装砲改、103 試製35.6cm三連装砲、121 94式高射装置、
// 3 10cm連装高角砲、10 12.7cm連装高角砲、46 九三式水中聴音機、125 61cm三連装(酸素)魚雷、267 12.7cm連装砲D型改二、
// 16 九七式艦攻、94 天山一二型(友永隊)。道具：u75 新型砲熕兵装資材、u94 新型兵装資材、u57 勲章。
describe('改修配方資料', () => {
    it('來源版本與總數（回歸用，來源更新時改）', () => {
        expect(AKASHI_COST_SOURCE.wikiLastModified).toBe('2026-11-24 23:38:03');
        expect(new Set(AKASHI_COST_BLOCKS.map(b => b.gear)).size).toBe(380);
        expect(AKASHI_COST_BLOCKS).toHaveLength(398);
        const upgrades = AKASHI_COST_BLOCKS.flatMap(b => b.upgrades);
        expect(upgrades).toHaveLength(211);
        expect(upgrades.filter(u => u.star).length).toBe(25);
    });

    it('41cm連装砲(8)：跨列的段階與更新消耗對到整個子區塊', () => {
        const [block, ...rest] = blocksOf(8);
        expect(rest).toEqual([]);
        // ★6 段橫跨長門與陸奥兩列，到上限 ★10 為止
        expect(block.stages).toEqual([
            [0, 6, { dev: [3, 4], screw: [2, 3], items: [['s', 8, 1]] }],
            [6, 10, { dev: [4, 7], screw: [3, 6], items: [['s', 8, 2]] }],
        ]);
        // 長門系／陸奥系／陸奥改二各自的曜日
        expect(block.helpers).toEqual([
            { ships: [80, 275, 541], days: '256' },
            { ships: [81, 276], days: '014' },
            { ships: [573], days: '01' },
        ]);
        // ★max 的兩列（陸奥、陸奥改二）共用同一組消耗，只有一筆更新
        expect(block.upgrades).toHaveLength(1);
        expect(block.upgrades[0].to).toBe(105); // 試製41cm三連装砲
        expect(block.upgrades[0].cost).toEqual({ dev: [12, 20], screw: [10, 15], items: [['s', 9, 2], ['u', 75, 2]] });
        expect(block.upgrades[0].helpers).toEqual(block.helpers);
    });

    it('46cm三連装砲改(276)：只有一個 ★max 消耗格時直接配對，更新不可的二番艦不列入更新', () => {
        const [block] = blocksOf(276);
        expect(block.upgrades).toHaveLength(1);
        const [upgrade] = block.upgrades;
        expect(upgrade.to).toBe(128); // 試製51cm連装砲
        expect(upgrade.cost).toEqual({ dev: [26, 51], screw: [13, 17], items: [['s', 9, 6], ['u', 75, 3], ['u', 94, 2]] });
        // 大和改 136、大和改二 911／改二重 916 可更新；武蔵改 148／546 的更新欄是「更新不可」，但仍可普通改修
        expect(upgrade.helpers.flatMap(h => h.ships)).toEqual([136, 911, 916]);
        expect(block.helpers.flatMap(h => h.ships)).toEqual([136, 911, 916, 148, 546]);
    });

    it('試製35.6cm三連装砲(103)：同一子區塊兩個 ★max 消耗格各自配對不同更新', () => {
        const [block] = blocksOf(103);
        expect(block.upgrades).toHaveLength(2);
        const [first, second] = block.upgrades;
        expect(first.to).toBe(328); // 35.6cm連装砲改
        expect(first.cost).toEqual({ dev: [35, 40], screw: [12, 15], items: [['s', 8, 3], ['u', 75, 3]] });
        expect(first.helpers).toEqual([{ ships: [150, 592], days: '123' }]); // 比叡改二
        expect(second.to).toBe(289); // 35.6cm三連装砲改(ダズル迷彩仕様)
        expect(second.cost).toEqual({ dev: [7, 10], screw: [6, 9], items: [['s', 7, 3], ['u', 75, 1], ['u', 94, 1]] });
        expect(second.helpers).toEqual([{ ships: [151], days: '45' }]); // 榛名改二
    });

    it('94式高射装置(121)：兩個子區塊的 ★6 消耗與更新目標不同', () => {
        const [first, second, ...rest] = blocksOf(121);
        expect(rest).toEqual([]);
        // ★6 段分別消耗 10cm連装高角砲 ×1 與 12.7cm連装高角砲 ×1
        expect(first.stages[1]).toEqual([6, 10, { dev: [4, 6], screw: [3, 5], items: [['s', 3, 1]] }]);
        expect(second.stages[1]).toEqual([6, 10, { dev: [4, 6], screw: [3, 5], items: [['s', 10, 1]] }]);
        // 更新目標：10cm連装高角砲＋高射装置（122）與 12.7cm高角砲＋高射装置（130）；★max 的開發／改修費率不同
        expect(first.upgrades.map(u => [u.to, u.cost.dev, u.cost.screw])).toEqual([[122, [8, 10], [5, 10]]]);
        expect(second.upgrades.map(u => [u.to, u.cost.dev, u.cost.screw])).toEqual([[130, [7, 9], [5, 9]]]);
        expect(first.upgrades[0].cost.items).toEqual([['s', 3, 2]]);
        expect(second.upgrades[0].cost.items).toEqual([['s', 10, 2]]);
    });

    it('九三式水中聴音機(46)：依五十鈴改二的曜日區分更新去向', () => {
        const [first, second, ...rest] = blocksOf(46);
        expect(rest).toEqual([]);
        // 兩個子區塊的五十鈴改二(141)都是月、木、金可普通改修；「※」那幾天只排除本分支的更新
        for (const block of [first, second]) expect(block.helpers.find(h => h.ships.includes(141))?.days).toBe('145');
        expect(first.upgrades.map(u => [u.to, u.star])).toEqual([[47, 3]]); // 三式水中探信儀★+3
        expect(first.upgrades[0].helpers.find(h => h.ships.includes(141))).toEqual({ ships: [141], days: '1' });
        expect(second.upgrades.map(u => [u.to, u.star])).toEqual([[149, 0]]); // 四式水中聴音機
        expect(second.upgrades[0].helpers.find(h => h.ships.includes(141))).toEqual({ ships: [141], days: '45' });
    });

    it('61cm三連装(酸素)魚雷(125)：只更新到後期型，不套用已取消的 ★+5', () => {
        const targets = blocksOf(125).flatMap(b => b.upgrades.map(u => [u.to, u.star]));
        // 61cm三連装(酸素)魚雷後期型(285)，產出星級 0；不得出現 61cm四連装(酸素)魚雷(15)★+5
        expect(targets).toEqual([[285, 0]]);
    });

    it('12.7cm連装砲D型改二(267)：兩子區塊資材相同、初期段消耗不同', () => {
        const [first, second, ...rest] = blocksOf(267);
        expect(rest).toEqual([]);
        expect(first.res).toEqual(second.res);
        expect(first.stages[0]).toEqual([0, 6, { dev: [6, 7], screw: [5, 6], items: [['s', 3, 2]] }]); // 10cm連装高角砲 ×2
        expect(second.stages[0]).toEqual([0, 6, { dev: [6, 7], screw: [5, 6], items: [['s', 10, 3]] }]); // 12.7cm連装高角砲 ×3
        expect(first.stages[1]).toEqual(second.stages[1]);
    });

    it('九七式艦攻(16)：兩子區塊依確實化策略加總 ★0→★MAX 的改修資材', () => {
        const [first, second, ...rest] = blocksOf(16);
        expect(rest).toEqual([]);
        // 從 fromStar 到 ★MAX 每步的改修資材；useConfirmed(star) 為真時取確實化費率（[1]），否則取一般費率（[0]）
        const screw = (block: AkashiCostBlock, fromStar: number, useConfirmed: (star: number) => boolean) => {
            let total = 0;
            for (let star = fromStar; star < 10; star++) {
                const stage = block.stages.find(([from, to]) => from <= star && star < to);
                expect(stage).toBeDefined();
                total += stage![2].screw[useConfirmed(star) ? 1 : 0]!;
            }
            return total;
        };
        const all = () => true;
        const fromSix = (star: number) => star >= 6;
        expect([screw(first, 0, all), screw(second, 0, all)]).toEqual([28, 28]);
        expect([screw(first, 0, fromSix), screw(second, 0, fromSix)]).toEqual([22, 28]);
        expect([screw(first, 6, all), screw(second, 6, all)]).toEqual([16, 16]);
    });

    it('天山一二型(友永隊)(94)：飛龍改二與改三都能普通改修，只有改三能更新', () => {
        const [block, ...rest] = blocksOf(94);
        expect(rest).toEqual([]);
        // 飛龍改二 196、飛龍改三 1031
        expect(block.helpers.flatMap(h => h.ships).sort((a, b) => a - b)).toEqual([196, 1031]);
        expect(block.upgrades).toHaveLength(1);
        expect(block.upgrades[0].to).toBe(570); // 流星改(友永隊)
        expect(block.upgrades[0].helpers.flatMap(h => h.ships)).toEqual([1031]);
    });

    it('特殊曜日：「?」只進待確認，不當作開放或關閉；提示「更新不可」只排除更新', () => {
        // Ro.43水偵(163)：Zara改(358) 月、火是「?」，金為◯
        const zara = blocksOf(163)[0].helpers.find(h => h.ships.includes(358));
        expect(zara).toEqual({ ships: [358], days: '5', unknownDays: '12' });
        // 12.7cm単装高角砲改二(379)：松改(702) 日、月、土的更新不可，但普通改修全週可用
        const [block] = blocksOf(379);
        expect(block.helpers.filter(h => h.ships.includes(702)).every(h => h.days === '0123456')).toBe(true);
        expect(block.upgrades[0].helpers.find(h => h.ships.includes(702))?.days).toBe('2345');
    });

    it('結構不變量：段階連續遞增、消耗數量為正、更新有目標與二番艦', () => {
        for (const block of AKASHI_COST_BLOCKS) {
            expect(block.res).toHaveLength(4);
            let last = 0;
            for (const [from, to] of block.stages) {
                expect(from).toBeGreaterThanOrEqual(last);
                expect(to).toBeGreaterThan(from);
                last = to;
            }
            for (const upgrade of block.upgrades) {
                expect(upgrade.helpers.length).toBeGreaterThan(0);
                expect(upgrade.cost.items.every(([, id, count]) => id > 0 && count > 0)).toBe(true);
            }
        }
    });
});
