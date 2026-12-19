import { describe, expect, it } from 'vitest';
import type { SortieLogRow } from '../utils/db';
import { compareDryCatch, itemCatchStats } from '../utils/item-catch-stats';
import { CATCH_SEASONS } from '../utils/catch-season';

const SAURY = 68;
const H = 3_600_000;
const NOW = 1_800_000_000_000;

let nextId = 1;
function row(over: Partial<SortieLogRow> & { useItemDrops?: number[] | undefined }): SortieLogRow {
    const id = nextId++;
    const base: SortieLogRow = {
        eventId: id, sortieKey: id, ts: NOW - 48 * H + id, map: '1-1', node: 1, boss: false,
        kind: 'battle', rank: 'S', seiku: null, enemyIds: [], enemyIdsEscort: [], drop: null, taiha: false,
    };
    const out = { ...base, ...over };
    // 沒指定＝已確認無道具；明確傳 undefined＝欄位缺席（不可考）。
    if (!('useItemDrops' in over)) out.useItemDrops = [];
    else if (over.useItemDrops === undefined) delete out.useItemDrops;
    return out;
}

const query = { itemId: SAURY, from: null, to: null, now: NOW };

describe('itemCatchStats', () => {
    it('分 S／A／其他，n 不含不可考，k 與條數分開', () => {
        const rows = [
            row({ rank: 'S', useItemDrops: [SAURY] }),
            row({ rank: 'S', useItemDrops: [] }),
            row({ rank: 'A', useItemDrops: [SAURY, SAURY] }),
            row({ rank: 'B', useItemDrops: [] }),
            row({ rank: 'S', useItemDrops: undefined }),
        ];
        const node = itemCatchStats(rows, query).areas[0].maps[0].nodes[0];
        expect(node.total).toEqual({ n: 4, k: 2, u: 1, caught: 3 });
        expect(node.byRank.S).toEqual({ n: 2, k: 1, u: 1, caught: 1 });
        expect(node.byRank.A).toEqual({ n: 1, k: 1, u: 0, caught: 2 });
        expect(node.byRank.other).toEqual({ n: 1, k: 0, u: 0, caught: 0 });
    });

    it('其他道具不算捕獲；從未捕獲的節點保留為 0', () => {
        const rows = [
            row({ node: 3, useItemDrops: [SAURY] }),
            row({ node: 5, useItemDrops: [69] }),
            row({ node: 5, useItemDrops: [] }),
        ];
        const nodes = itemCatchStats(rows, query).areas[0].maps[0].nodes;
        expect(nodes.map(n => [n.node, n.total.n, n.total.k])).toEqual([[3, 1, 1], [5, 2, 0]]);
    });

    it('首筆捕獲不改變節點分母', () => {
        const dry = [row({ node: 2 }), row({ node: 2 })];
        const before = itemCatchStats(dry, query).areas[0].maps[0].nodes[0].total;
        const after = itemCatchStats([...dry, row({ node: 2, useItemDrops: [SAURY] })], query)
            .areas[0].maps[0].nodes[0].total;
        expect(before).toEqual({ n: 2, k: 0, u: 0, caught: 0 });
        expect(after).toEqual({ n: 3, k: 1, u: 0, caught: 1 });
    });

    it('同大海域不同圖分開彙總，基地空襲不列入', () => {
        const rows = [
            row({ map: '3-3', useItemDrops: [SAURY] }),
            row({ map: '3-5', useItemDrops: [] }),
            row({ map: '3-5', kind: 'raid', rank: '', useItemDrops: undefined }),
            row({ map: '1-1', useItemDrops: [SAURY] }),
        ];
        const stats = itemCatchStats(rows, query);
        expect(stats.areas.map(a => a.area)).toEqual([1, 3]);
        const area3 = stats.areas[1];
        expect(area3.total).toEqual({ n: 2, k: 1, u: 0, caught: 1 });
        expect(area3.maps.map(m => [m.map, m.total.caught])).toEqual([['3-3', 1], ['3-5', 0]]);
        expect(stats.unknown).toBe(0);
    });

    it('一趟多個漁點：場數與趟數分計', () => {
        const rows = [
            row({ sortieKey: 100, node: 1, useItemDrops: [SAURY] }),
            row({ sortieKey: 100, node: 4, useItemDrops: [SAURY] }),
            row({ sortieKey: 200, node: 1, useItemDrops: [] }),
        ];
        const map = itemCatchStats(rows, query).areas[0].maps[0];
        expect(map.total.n).toBe(3);
        expect(map.sorties).toBe(2);
        expect(map.nodes.map(n => n.sorties)).toEqual([2, 1]);
    });

    it('連續無魚場數只計已知場次，另列其間的不可考', () => {
        const rows = [
            row({ useItemDrops: [SAURY] }),
            row({ rank: 'S', useItemDrops: [] }),
            row({ useItemDrops: undefined }),
            row({ rank: 'A', useItemDrops: [69] }),
            row({ rank: 'B', useItemDrops: [] }),
        ];
        expect(itemCatchStats(rows, query).areas[0].dryStreak).toEqual({ n: 3, s: 1, a: 1, u: 1 });
    });

    it('期間內沒有捕獲時沒有連續無魚起點', () => {
        const stats = itemCatchStats([row({}), row({})], query);
        expect(stats.areas[0].dryStreak).toBeNull();
        expect(stats.firstCatchTs).toBeNull();
        expect(stats.caught).toBe(0);
    });

    it('同時間依 event id 排序決定最後一場', () => {
        const ts = NOW - H;
        const rows = [
            row({ eventId: 901, ts, useItemDrops: [] }),
            row({ eventId: 900, ts, useItemDrops: [SAURY] }),
        ];
        expect(itemCatchStats(rows, query).areas[0].dryStreak).toEqual({ n: 1, s: 1, a: 0, u: 0 });
    });

    it('期間含端點；近 6／24 小時以截止時間為基準', () => {
        const to = NOW - 100 * H;
        const rows = [
            row({ ts: to - 30 * H, useItemDrops: [SAURY] }),
            row({ ts: to - 10 * H, useItemDrops: [SAURY] }),
            row({ ts: to - 2 * H, useItemDrops: [SAURY, SAURY] }),
            row({ ts: to, useItemDrops: [] }),
            row({ ts: to + 1, useItemDrops: [SAURY] }),
        ];
        const stats = itemCatchStats(rows, { ...query, from: to - 30 * H, to });
        const area = stats.areas[0];
        expect(stats.caught).toBe(4);
        expect(area.recent6h).toBe(2);
        expect(area.recent24h).toBe(3);
        expect(area.lastCatchTs).toBe(to - 2 * H);
        expect(area.lastBattleTs).toBe(to);
        expect(stats.observedFrom).toBe(to - 30 * H);
        expect(stats.observedTo).toBe(to);
    });

    it('2026 季官方截止邊界：end-1 與 end 計入，end+1 排除；全部期間不套季別限制', () => {
        const s2026 = CATCH_SEASONS.find(sn => sn.id === '2026')!;
        expect(s2026.end).toBe(Date.parse('2026-12-18T11:00:00+09:00'));
        const rows = [
            row({ ts: s2026.end! - 1, useItemDrops: [SAURY] }),
            row({ ts: s2026.end!, useItemDrops: [SAURY] }),
            row({ ts: s2026.end! + 1, useItemDrops: [SAURY] }),
        ];
        expect(itemCatchStats(rows, { ...query, from: s2026.start, to: s2026.end }).caught).toBe(2);
        expect(itemCatchStats(rows, { ...query, from: null, to: null }).caught).toBe(3);
    });

    it('只有不可考紀錄時不顯示成 0 次未命中', () => {
        const stats = itemCatchStats([row({ useItemDrops: undefined, imported: true })], query);
        expect(stats.unknown).toBe(1);
        expect(stats.areas[0].total).toEqual({ n: 0, k: 0, u: 1, caught: 0 });
        expect(stats.areas[0].dryStreak).toBeNull();
    });

    it('沒有紀錄時觀測區間為 null', () => {
        expect(itemCatchStats([], query)).toEqual({
            itemId: SAURY, caught: 0, firstCatchTs: null, lastCatchTs: null,
            observedFrom: null, observedTo: null, unknown: 0, areas: [],
        });
    });

    it('活動海域不列入', () => {
        const stats = itemCatchStats([
            row({ map: '62-5', useItemDrops: [SAURY] }),
            row({ map: '1-5', useItemDrops: [SAURY] }),
        ], query);
        expect(stats.areas.map(a => a.area)).toEqual([1]);
        expect(stats.caught).toBe(1);
    });

    describe('換曲範圍（grounds）', () => {
        const grounds = { '1-1': 'all', '2-2': 'boss' } as const;
        const q = { ...query, grounds };

        it('全部戰鬥的圖都算；只算 Boss 的圖略過非 Boss 的無魚戰；範圍外的圖無魚不列入', () => {
            const stats = itemCatchStats([
                row({ map: '1-1', node: 1 }),
                row({ map: '1-1', node: 2, boss: true }),
                row({ map: '2-2', node: 3 }),
                row({ map: '2-2', node: 3, useItemDrops: undefined }),
                row({ map: '2-2', node: 9, boss: true }),
                row({ map: '7-1', node: 1 }),
            ], q);
            expect(stats.areas.map(a => a.maps.map(m => [m.map, m.nodes.map(n => n.node)]))).toEqual([
                [['1-1', [1, 2]]], [['2-2', [9]]],
            ]);
            expect(stats.unknown).toBe(0);
            expect(stats.areas.every(a => a.outside === 0)).toBe(true);
        });

        it('範圍外撈到的照算並標 outside；同節點的範圍外無魚戰不列入', () => {
            const stats = itemCatchStats([
                row({ map: '2-2', node: 3, useItemDrops: [SAURY] }),
                row({ map: '2-2', node: 3 }),
                row({ map: '2-2', node: 9, boss: true }),
                row({ map: '7-1', node: 1, useItemDrops: [SAURY, SAURY] }),
            ], q);
            const map22 = stats.areas[0].maps[0];
            expect(map22.outside).toBe(1);
            expect(map22.nodes.find(n => n.node === 3)).toMatchObject({ outside: 1, total: { n: 1, k: 1, u: 0, caught: 1 } });
            expect(map22.nodes.find(n => n.node === 9)?.outside).toBe(0);
            expect(stats.areas[1]).toMatchObject({ area: 7, outside: 1 });
            expect(stats.caught).toBe(3);
        });

        it('指定節點字母與 Boss：命中指定點或 Boss 才算，同圖非參考點無魚略過、有魚標 outside', () => {
            // 1-4：edge 8／15 均為 H、edge 6 為 F、edge 12 為 L（Boss）
            const g = { '1-4': { boss: true, nodes: ['H', 'I', 'J'] }, '1-6': { nodes: ['D', 'I', 'J'] } } as const;
            const stats = itemCatchStats([
                row({ map: '1-4', node: 6 }),                              // F，無魚 → 略過
                row({ map: '1-4', node: 6, useItemDrops: [SAURY] }),       // F，有魚 → 照算且標 outside
                row({ map: '1-4', node: 8 }),                              // H，算
                row({ map: '1-4', node: 15, useItemDrops: [SAURY] }),      // H（另一條 edge），算
                row({ map: '1-4', node: 12, boss: true }),                 // Boss L，算
                row({ map: '1-6', node: 11 }),                             // 1-6 edge 11＝D，算（無 Boss）
                row({ map: '1-6', node: 1 }),                              // 1-6 edge 1＝A，無魚 → 略過
            ], { ...query, grounds: g });
            const map14 = stats.areas[0].maps.find(m => m.map === '1-4')!;
            expect(map14.outside).toBe(1);
            expect(map14.nodes.map(n => [n.node, n.total.n, n.outside])).toEqual([
                [6, 1, 1], [8, 1, 0], [12, 1, 0], [15, 1, 0],
            ]);
            const map16 = stats.areas[0].maps.find(m => m.map === '1-6')!;
            expect(map16.nodes.map(n => n.node)).toEqual([11]);
            expect(map16.outside).toBe(0);
        });

        it('沒有 grounds 時全部列出、outside 為 0', () => {
            const stats = itemCatchStats([row({ map: '7-1', node: 1 }), row({ map: '2-2', node: 3 })], query);
            expect(stats.areas.length).toBe(2);
            expect(stats.areas.every(a => a.outside === 0)).toBe(true);
        });

        it('2026 季：重疊的 13 張海域依 2025 掉落表收斂至參考點，僅換曲的 2-1～2-4 維持原範圍，未換曲的 7-4 依往年點位列入', () => {
            const g = CATCH_SEASONS.find(sn => sn.id === '2026')?.likelyGrounds ?? {};
            expect(Object.keys(g).sort()).toEqual(['1-1', '1-2', '1-3', '1-4', '1-5', '1-6', '2-1', '2-2', '2-3', '2-4',
                '3-1', '3-2', '3-3', '3-4', '3-5', '6-1', '6-5', '7-4']);
            expect(g['1-3']).toBe('boss');
            expect(g['2-2']).toBe('boss');
            expect(g['3-1']).toBe('boss');
            expect(g['2-1']).toBe('all');
            expect(g['2-3']).toBe('all');
            expect(g['2-4']).toBe('all');
            expect(g['1-4']).toEqual({ boss: true, nodes: ['H', 'I', 'J'] });
            expect(g['1-6']).toEqual({ nodes: ['D', 'I', 'J'] });
            expect(g['6-5']).toEqual({ boss: true, nodes: ['D', 'F', 'I', 'J'] });
            expect(g['7-4']).toEqual({ boss: true, nodes: ['H', 'J'] });
        });
    });

    describe('recentOutcomes（最近 12 場節奏）', () => {
        it('依時間由舊到新（同時間依 eventId）只保留最後 12 場並區分三態與勝利等級', () => {
            const ts = NOW - 2 * H;
            const rows: SortieLogRow[] = [];
            // 前 4 場應被截掉
            for (let i = 0; i < 4; i++) rows.push(row({ eventId: 10 + i, ts: NOW - (10 - i) * H, map: '1-4', node: 8, useItemDrops: [SAURY] }));
            // 接著 12 場（含同時間 eventId 順序、多尾、S/A/other、不可考）
            rows.push(
                row({ eventId: 201, ts, map: '1-4', node: 10, rank: 'S', useItemDrops: [SAURY, SAURY] }),
                row({ eventId: 200, ts, map: '1-4', node: 8, rank: 'A', useItemDrops: [] }),
                row({ eventId: 202, ts: ts + 1000, map: '1-1', node: 2, rank: 'B', useItemDrops: [] }),
                row({ eventId: 203, ts: ts + 2000, map: '1-1', node: 2, rank: 'S', useItemDrops: undefined }),
            );
            for (let i = 0; i < 8; i++) {
                rows.push(row({ eventId: 300 + i, ts: ts + (10 + i) * 1000, map: '1-4', node: 8, rank: 'S', useItemDrops: i === 7 ? [SAURY] : [] }));
            }
            const stats = itemCatchStats(rows, query);
            const area1 = stats.areas[0];
            expect(area1.recentOutcomes).toHaveLength(12);
            expect(area1.recentOutcomes[0]).toEqual({ caught: 0, rank: 'A', ts, map: '1-4', node: 8 });
            expect(area1.recentOutcomes[1]).toEqual({ caught: 2, rank: 'S', ts, map: '1-4', node: 10 });
            expect(area1.recentOutcomes[2]).toEqual({ caught: 0, rank: 'other', ts: ts + 1000, map: '1-1', node: 2 });
            expect(area1.recentOutcomes[3]).toEqual({ caught: null, rank: 'S', ts: ts + 2000, map: '1-1', node: 2 });
            expect(area1.recentOutcomes[11]).toEqual({ caught: 1, rank: 'S', ts: ts + 17_000, map: '1-4', node: 8 });

            // 1-4 自己也有前 4 場＋後 10 場＝14 場，會截成最後 12 場
            const map14 = area1.maps.find(m => m.map === '1-4')!;
            expect(map14.recentOutcomes).toHaveLength(12);
            expect(map14.recentOutcomes[0].ts).toBe(NOW - 8 * H);
            expect(map14.recentOutcomes[11].caught).toBe(1);
        });
    });

    describe('compareDryCatch（連續無獲優先排序）', () => {
        it('打過但全沒魚的海域排在較少連槓前，同場數時從未捕獲優先，只有不可考排最後', () => {
            const stats = itemCatchStats([
                // 3-3：有捕獲後 4 場沒魚
                row({ map: '3-3', useItemDrops: [SAURY] }),
                row({ map: '3-3', useItemDrops: [] }),
                row({ map: '3-3', useItemDrops: [] }),
                row({ map: '3-3', useItemDrops: [] }),
                row({ map: '3-3', useItemDrops: [] }),
                // 3-5：打 6 場全沒魚（dryStreak === null, total.n === 6）
                row({ map: '3-5', useItemDrops: [] }),
                row({ map: '3-5', useItemDrops: [] }),
                row({ map: '3-5', useItemDrops: [] }),
                row({ map: '3-5', useItemDrops: [] }),
                row({ map: '3-5', useItemDrops: [] }),
                row({ map: '3-5', useItemDrops: [] }),
                // 3-2：有捕獲後 6 場沒魚（同場數 6，應排在從未捕獲的 3-5 後面）
                row({ map: '3-2', useItemDrops: [SAURY] }),
                row({ map: '3-2', useItemDrops: [] }),
                row({ map: '3-2', useItemDrops: [] }),
                row({ map: '3-2', useItemDrops: [] }),
                row({ map: '3-2', useItemDrops: [] }),
                row({ map: '3-2', useItemDrops: [] }),
                row({ map: '3-2', useItemDrops: [] }),
                // 3-1：只有不可考（應排在 0 場無獲的 3-4 後面）
                row({ map: '3-1', useItemDrops: undefined }),
                // 3-4：剛捕獲（0 場無獲）
                row({ map: '3-4', useItemDrops: [SAURY] }),
            ], query);
            const sorted = [...stats.areas[0].maps].sort(compareDryCatch).map(m => m.map);
            expect(sorted).toEqual(['3-5', '3-2', '3-3', '3-4', '3-1']);
        });
    });
});
