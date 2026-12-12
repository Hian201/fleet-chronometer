// 改修試算純函式（utils/akashi-cost.ts）。以已提交的 AKASHI_COST_BLOCKS 驗證具名案例，邊界另用手寫的小型資料表。
// 裝備：16 九七式艦攻、121 94式高射装置、3 10cm連装高角砲、10 12.7cm連装高角砲、267 12.7cm連装砲D型改二、
// 94 天山一二型(友永隊)、570 流星改(友永隊)、18 流星、52 流星改、466 流星改(熟練)、297 九六式艦戰。
import { describe, expect, it } from 'vitest';
import { AKASHI_COST_BLOCKS, type AkashiCostBlock } from '../utils/akashi-cost-data';
import {
    computeCost, pickDefaultBody, rankRoutes, resolveSegments, routesTo,
    type AkashiStrategy, type CapOf, type CostBody, type CostInventory, type CostResult, type CostRoute, type GearInstance,
} from '../utils/akashi-cost';

const B = AKASHI_COST_BLOCKS;
const cap10: CapOf = () => 10;
/** 流星改(熟練) 的改修上限只有 ★4（配方只到 [0,4)）。 */
const capRyuusei: CapOf = g => (g === 466 ? 4 : 10);
const blockIdx = (gear: number, nth = 0): number => B.map((b, i) => (b.gear === gear ? i : -1)).filter(i => i >= 0)[nth];
const inst = (id: number, mst: number, level: number, extra: Partial<GearInstance> = {}): GearInstance =>
    ({ id, mst, level, locked: false, inUse: false, ...extra });
const BIG = new Map([[5, 9999], [7, 9999], [8, 9999]]);
const inventory = (slotItems: readonly GearInstance[] = [], extra: Partial<CostInventory> = {}): CostInventory =>
    ({ known: true, materials: BIG, useitems: new Map(), slotItems, ...extra });
const assumed = (level = 0): CostBody => ({ kind: 'assumed', level });

function run(opts: {
    route: CostRoute; bodyLevel?: number; endStar: number; strategy?: AkashiStrategy; capOf?: CapOf;
    ownedShips?: ReadonlySet<number> | null; picks?: ReadonlyMap<string, number>; body?: CostBody; inv?: CostInventory;
}) {
    const strategy = opts.strategy ?? 'sure6';
    const resolved = resolveSegments({
        route: opts.route, blocks: B, bodyLevel: opts.bodyLevel ?? 0, endStar: opts.endStar, strategy,
        capOf: opts.capOf ?? cap10, ownedShips: opts.ownedShips ?? null, picks: opts.picks ?? new Map(),
    });
    const cost = computeCost({ route: opts.route, blocks: B, resolved, body: opts.body ?? assumed(opts.bodyLevel ?? 0), strategy, inventory: opts.inv ?? inventory() });
    return { resolved, cost };
}
const ok = (c: CostResult) => {
    if (c.status !== 'ok') throw new Error('expected ok');
    return c;
};
const need = (c: CostResult, key: string): number | undefined => ok(c).rows.find(r => r.key === key)?.need;

describe('九七式艦攻(16) 兩個子區塊', () => {
    const route: CostRoute = { start: 16, hops: [] };
    const a = blockIdx(16, 0);
    const b = blockIdx(16, 1);

    it('各策略下兩組各自選定的改修資材', () => {
        const pick = (block: number) => new Map([['0:0-6', block]]);
        // 全程確實化：兩組都是 28，各段合併，不必選
        for (const block of [a, b]) {
            const { resolved, cost } = run({ route, endStar: 10, strategy: 'sure', picks: pick(block) });
            expect(resolved.segments.map(s => s.status)).toEqual(['merged', 'merged']);
            expect(need(cost, 'm:8')).toBe(28);
        }
        // ★6 起確實化：★0～★5 每步 1 或 2，全程 22 或 28
        expect(need(run({ route, endStar: 10, picks: pick(a) }).cost, 'm:8')).toBe(22);
        expect(need(run({ route, endStar: 10, picks: pick(b) }).cost, 'm:8')).toBe(28);
        // 全程一般：6 步 + 4 步 × 3
        expect(need(run({ route, endStar: 10, strategy: 'normal', picks: pick(a) }).cost, 'm:8')).toBe(6 + 12);
        // 從 ★6 起算兩組皆 16，合併
        const from6 = run({ route, bodyLevel: 6, endStar: 10 });
        expect(from6.resolved.segments.map(s => s.status)).toEqual(['merged']);
        expect(need(from6.cost, 'm:8')).toBe(16);
    });

    it('resolveSegments：持有兩組二番艦時，sure6 自動選較省的一組，sure 合併', () => {
        const owned = new Set([91, 89]); // 飛龍／蒼龍那組、與另一組各一艘
        const r6 = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: owned, picks: new Map() });
        const [low, high] = r6.segments;
        expect(low).toMatchObject({ key: '0:0-6', status: 'auto', reason: 'cheaper' });
        expect(low.groups).toHaveLength(2);
        expect(low.groups[low.chosen!].candidates[0].block).toBe(a);
        expect(high).toMatchObject({ key: '0:6-10', status: 'merged' });
        expect(r6.pending).toEqual([]);
        const rs = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure', capOf: cap10, ownedShips: owned, picks: new Map() });
        expect(rs.segments[0].status).toBe('merged');
    });

    it('只持有較貴那組的二番艦時自動選它；持有艦清單未載入時標不可考', () => {
        const only = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: new Set([89]), picks: new Map() });
        expect(only.segments[0]).toMatchObject({ status: 'auto', reason: 'onlyHeldHelper' });
        expect(only.segments[0].groups[only.segments[0].chosen!].candidates[0].block).toBe(b);
        const none = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: new Set([1]), picks: new Map() });
        expect(none.segments[0]).toMatchObject({ status: 'auto', reason: 'cheaper', missingHelpers: true });
        const unknown = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: null, picks: new Map() });
        expect(unknown.segments[0]).toMatchObject({ status: 'auto', reason: 'cheaper', helpersUnknown: true });
    });
});

describe('94式高射装置(121) ★6 段消耗不同種類', () => {
    const route: CostRoute = { start: 121, hops: [] };
    const owned = new Set([330, 428]); // 兩個子區塊各持有一組二番艦

    it('無法比較時 pending，不給合計；選定後算得出', () => {
        const { resolved, cost } = run({ route, bodyLevel: 6, endStar: 10, ownedShips: owned });
        expect(resolved.segments).toHaveLength(1);
        expect(resolved.segments[0]).toMatchObject({ key: '0:6-10', status: 'pending' });
        expect(resolved.segments[0].groups).toHaveLength(2);
        expect(resolved.pending).toEqual(['0:6-10']);
        expect(cost).toEqual({ status: 'pending', pending: ['0:6-10'] });

        const picked = run({ route, bodyLevel: 6, endStar: 10, ownedShips: owned, picks: new Map([['0:6-10', blockIdx(121, 0)]]) });
        expect(picked.resolved.segments[0].status).toBe('picked');
        expect(need(picked.cost, 's:3')).toBe(4);
        expect(need(picked.cost, 's:10')).toBeUndefined();
        expect(need(picked.cost, 'm:7')).toBe(6 * 4);
        expect(need(picked.cost, 'm:8')).toBe(5 * 4);
        const other = run({ route, bodyLevel: 6, endStar: 10, ownedShips: owned, picks: new Map([['0:6-10', blockIdx(121, 1)]]) });
        expect(need(other.cost, 's:10')).toBe(4);
    });
});

describe('12.7cm連装砲D型改二(267) 初期段依消耗裝備選組合', () => {
    const route: CostRoute = { start: 267, hops: [] };
    it('兩組二番艦都持有 → pending；只持有一組 → 自動', () => {
        const both = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: new Set([302, 1033]), picks: new Map() });
        expect(both.segments.map(s => [s.key, s.status])).toEqual([['0:0-6', 'pending'], ['0:6-10', 'merged']]);
        const one = resolveSegments({ route, blocks: B, bodyLevel: 0, endStar: 10, strategy: 'sure6', capOf: cap10, ownedShips: new Set([1033]), picks: new Map() });
        expect(one.segments[0]).toMatchObject({ status: 'auto', reason: 'onlyHeldHelper' });
        expect(one.segments[0].groups[one.segments[0].chosen!].candidates[0].block).toBe(blockIdx(267, 1));
    });
});

describe('多跳更新：天山一二型(友永隊)(94) → 流星改(友永隊)(570)', () => {
    it('★0 起、★6 起確實化，更新後繼續至 ★MAX：開發／改修資材 300／191', () => {
        const { routes } = routesTo(570, B);
        expect(routes).toContainEqual({ start: 94, hops: [{ to: 570, star: 0 }] });
        const route: CostRoute = { start: 94, hops: [{ to: 570, star: 0 }] };
        const { resolved, cost } = run({ route, endStar: 10 });
        expect(resolved.segments.map(s => s.key)).toEqual(['0:0-6', '0:6-10', '0:upgrade', '1:0-6', '1:6-10']);
        expect(cost.status).toBe('ok');
        expect(need(cost, 'm:7')).toBe(300);
        expect(need(cost, 'm:8')).toBe(191);
        const steps = ok(cost).steps;
        expect(steps.map(s => [s.kind, s.hopIndex, s.from, s.to, s.count])).toEqual([
            ['improve', 0, 0, 6, 6], ['improve', 0, 6, 10, 4], ['upgrade', 0, 10, 0, 1], ['improve', 1, 0, 6, 6], ['improve', 1, 6, 10, 4],
        ]);
        expect(ok(cost).incomplete).toBe(false);
    });
});

describe('pickDefaultBody', () => {
    it('改修取未達上限者中最高、更新取最高（含 ★MAX）', () => {
        const list = [inst(1, 52, 10), inst(2, 52, 6), inst(3, 52, 0)];
        expect(pickDefaultBody(52, 10, 'improve', list, true)).toMatchObject({ kind: 'held', reason: 'belowCap', instance: { id: 2 } });
        expect(pickDefaultBody(52, 10, 'upgrade', list, true)).toMatchObject({ kind: 'held', reason: 'highest', instance: { id: 1 } });
    });

    it('全部達上限：改修取最高並標 reached', () => {
        const list = [inst(5, 52, 10), inst(4, 52, 10)];
        const pick = pickDefaultBody(52, 10, 'improve', list, true);
        expect(pick).toMatchObject({ kind: 'held', reason: 'allCapped', reached: true, instance: { id: 4 } });
    });

    it('同為 ★0 時鎖定或使用中者優先，其餘依 id 升冪', () => {
        const plain = [inst(9, 52, 0), inst(3, 52, 0), inst(7, 52, 0, { locked: true })];
        expect(pickDefaultBody(52, 10, 'improve', plain, true)).toMatchObject({ instance: { id: 7 } });
        const inUse = [inst(9, 52, 0, { inUse: true }), inst(3, 52, 0), inst(2, 52, 0, { locked: null })];
        expect(pickDefaultBody(52, 10, 'improve', inUse, true)).toMatchObject({ instance: { id: 9 } });
        const ids = [inst(9, 52, 0), inst(3, 52, 0)];
        expect(pickDefaultBody(52, 10, 'improve', ids, true)).toMatchObject({ instance: { id: 3 } });
        // 非 ★0 的同星級不看鎖定
        const lvl = [inst(8, 52, 6), inst(4, 52, 6, { locked: true }), inst(2, 52, 6)];
        expect(pickDefaultBody(52, 10, 'improve', lvl, true)).toMatchObject({ instance: { id: 2 } });
    });

    it('裝備庫未載入或未持有 → 假設 ★0', () => {
        expect(pickDefaultBody(52, 10, 'improve', [inst(1, 52, 6)], false)).toEqual({ kind: 'assumed', level: 0, reason: 'inventoryUnknown' });
        expect(pickDefaultBody(52, 10, 'improve', [], true)).toEqual({ kind: 'assumed', level: 0, reason: 'notHeld' });
    });
});

describe('routesTo 與 rankRoutes：流星改(熟練)(466)', () => {
    const { routes } = routesTo(466, B);
    const bodyFrom = (list: readonly GearInstance[]) => (route: CostRoute) =>
        pickDefaultBody(route.start, capRyuusei(route.start), route.hops.length > 0 ? 'upgrade' : 'improve', list.filter(i => i.mst === route.start), true);

    it('列出三條路線：直接升星、流星改、流星→流星改', () => {
        expect(routes).toHaveLength(3);
        expect(routes).toContainEqual({ start: 466, hops: [] });
        expect(routes).toContainEqual({ start: 52, hops: [{ to: 466, star: 0 }] });
        expect(routes).toContainEqual({ start: 18, hops: [{ to: 52, star: 5 }, { to: 466, star: 0 }] });
    });

    it('持有流星改 ★6 與流星 ★0：流星改路線第一、剩 5 次、手上最接近', () => {
        const ranked = rankRoutes(routes, bodyFrom([inst(1, 52, 6), inst(2, 18, 0)]), capRyuusei);
        expect(ranked.map(r => [r.route.start, r.category, r.ops])).toEqual([[52, 2, 5], [18, 2, 17], [466, 4, 4]]);
        expect(ranked.map(r => r.badge)).toEqual(['closest', null, null]);
    });

    it('完全未持有：流星改 11 次、流星 17 次、假設直接升星 4 次，第一條標從頭取得最短', () => {
        const ranked = rankRoutes(routes, bodyFrom([]), capRyuusei);
        expect(ranked.map(r => [r.route.start, r.category, r.ops, r.hops])).toEqual([[52, 3, 11, 1], [18, 3, 17, 2], [466, 4, 4, 0]]);
        expect(ranked[0].badge).toBe('fromScratch');
        expect(ranked.every(r => r.body.kind === 'assumed')).toBe(true);
    });

    it('已持有目標：直接升星為類別 ①，排在其他類別之前', () => {
        const ranked = rankRoutes(routes, bodyFrom([inst(1, 466, 1), inst(2, 52, 10)]), capRyuusei);
        expect(ranked[0]).toMatchObject({ category: 1, ops: 3, badge: 'closest' });
        expect(ranked[0].route.start).toBe(466);
    });
});

describe('computeCost 起始本體與庫存', () => {
    // 297 九六式艦戰 ★0～★5 不耗裝備，資材另備足，避免干擾缺口計數。
    const r297: CostRoute = { start: 297, hops: [] };

    it('假設 ★0 但未持有：起始本體列為缺口並計入', () => {
        const c = ok(run({ route: r297, endStar: 1 }).cost);
        expect(c.startBody).toEqual({ mst: 297, assumedLevel: 0, heldCount: 0, heldMax: null, status: 'short' });
        expect(c.shortCount).toBe(1);
        expect(c.reached).toBe(false);
    });

    it('假設 ★6 但只持有 ★0：起始本體列為缺口', () => {
        const c = ok(run({ route: r297, bodyLevel: 6, endStar: 7, body: assumed(6), inv: inventory([inst(1, 297, 0)]) }).cost);
        expect(c.startBody).toMatchObject({ heldCount: 1, heldMax: 0, status: 'short' });
        expect(c.shortCount).toBeGreaterThanOrEqual(1);
    });

    it('零步驟：持有本體標達標；假設本體仍列起始本體、不標達標', () => {
        const held = ok(run({ route: r297, endStar: 0, body: { kind: 'held', instance: inst(1, 297, 0) } }).cost);
        expect(held).toMatchObject({ steps: [], reached: true, shortCount: 0 });
        expect(held.startBody).toBeUndefined();
        const hypo = ok(run({ route: r297, endStar: 0 }).cost);
        expect(hypo.steps).toEqual([]);
        expect(hypo.reached).toBe(false);
        expect(hypo.startBody?.status).toBe('short');
    });

    it('裝備庫未載入：起始本體與各列都是不可考', () => {
        const c = ok(run({ route: r297, endStar: 1, inv: inventory([], { known: false }) }).cost);
        expect(c.startBody?.status).toBe('unknown');
        expect(c.rows.every(r => r.status === 'unknown' && r.avail === null && r.gap === null)).toBe(true);
        expect(c.shortCount).toBe(0);
    });

    it('同型供需重疊：只有一門未鎖定的 10cm連装高角砲 ★0，假設本體 ★0 → ★1 時不得兩列皆足夠', () => {
        const route: CostRoute = { start: 3, hops: [] };
        const c = ok(run({ route, endStar: 1, inv: inventory([inst(1, 3, 0)]) }).cost);
        expect(c.startBody?.status).toBe('enough');
        const row = c.rows.find(r => r.key === 's:3')!;
        expect(row).toMatchObject({ need: 1, avail: 0, gap: 1, status: 'short' });
        expect(c.shortCount).toBe(1);
        // 另有一門已鎖定的可充當本體，消耗池就不必扣
        const two = ok(run({ route, endStar: 1, inv: inventory([inst(1, 3, 0), inst(2, 3, 0, { locked: true })]) }).cost);
        expect(two.rows.find(r => r.key === 's:3')).toMatchObject({ avail: 1, status: 'enough' });
        // 兩門未鎖定：一門當本體、一門消耗
        const pair = ok(run({ route, endStar: 1, inv: inventory([inst(1, 3, 0), inst(2, 3, 0)]) }).cost);
        expect(pair.rows.find(r => r.key === 's:3')).toMatchObject({ avail: 1, status: 'enough' });
        expect(pair.shortCount).toBe(0);
    });

    it('持有本體不得再當材料', () => {
        const route: CostRoute = { start: 3, hops: [] };
        const c = ok(run({ route, endStar: 1, body: { kind: 'held', instance: inst(1, 3, 0) }, inv: inventory([inst(1, 3, 0)]) }).cost);
        expect(c.rows.find(r => r.key === 's:3')).toMatchObject({ avail: 0, status: 'short' });
    });

    it('鎖定狀態不明（locked=null）的候選：該列不可考', () => {
        const route: CostRoute = { start: 3, hops: [] };
        const body: CostBody = { kind: 'held', instance: inst(1, 3, 0) };
        const c = ok(run({ route, endStar: 1, body, inv: inventory([inst(1, 3, 0), inst(2, 3, 0, { locked: null })]) }).cost);
        expect(c.rows.find(r => r.key === 's:3')).toMatchObject({ avail: null, gap: null, status: 'unknown' });
        // 鎖定的、使用中的、已改修的不算候選，不影響判定
        const c2 = ok(run({ route, endStar: 1, body, inv: inventory([inst(1, 3, 0), inst(2, 3, 0, { locked: null, inUse: true }), inst(3, 3, 4, { locked: null })]) }).cost);
        expect(c2.rows.find(r => r.key === 's:3')).toMatchObject({ avail: 0, status: 'short' });
    });

    it('資材與道具缺口：缺項視為 0，最低為零', () => {
        const route: CostRoute = { start: 297, hops: [{ to: 294, star: 0 }] };
        const c = ok(run({ route, endStar: 0, bodyLevel: 10, body: { kind: 'held', instance: inst(1, 297, 10) }, inv: inventory([], { materials: new Map([[7, 3]]) }) }).cost);
        expect(c.rows.map(r => r.key)).toEqual(['m:7', 'm:8', 's:2']);
        // 297 的兩個子區塊更新到 294：確實化開發 6／8，自動選較省的 6
        expect(c.rows[0]).toMatchObject({ need: 6, avail: 3, gap: 3, status: 'short' });
        expect(c.rows[1]).toMatchObject({ avail: 0, status: 'short' });
    });
});

describe('配方缺口與未記載費率', () => {
    it('途經沒有配方的星級：該段 unknownRecipe，合計標不完整，已知部分照加', () => {
        // 466 只有 ★0～★3 的配方
        const route: CostRoute = { start: 466, hops: [] };
        const { resolved, cost } = run({ route, endStar: 10 });
        expect(resolved.segments.map(s => [s.key, s.status])).toEqual([['0:0-4', 'merged'], ['0:4-10', 'unknownRecipe']]);
        expect(resolved.segments[1].groups).toEqual([]);
        const c = ok(cost);
        expect(c.incomplete).toBe(true);
        expect(c.steps.map(s => [s.from, s.to, s.count, s.status])).toEqual([[0, 4, 4, 'ok'], [4, 10, 6, 'unknownRecipe']]);
        expect(need(cost, 'm:7')).toBe(9 * 4);
    });

    it('費率為 null 的步驟標 unknownRecipe，其餘欄位照加', () => {
        const blocks: AkashiCostBlock[] = [
            { gear: 1, res: [1, 0, 0, 0], stages: [[0, 2, { dev: [null, null], screw: [2, 3], items: [['s', 1, 1]] }]], helpers: [], upgrades: [] },
        ];
        const resolved = resolveSegments({ route: { start: 1, hops: [] }, blocks, bodyLevel: 0, endStar: 2, strategy: 'normal', capOf: cap10, ownedShips: null, picks: new Map() });
        const c = ok(computeCost({ route: { start: 1, hops: [] }, blocks, resolved, body: assumed(), strategy: 'normal', inventory: inventory() }));
        expect(c.incomplete).toBe(true);
        expect(c.steps).toHaveLength(1);
        expect(c.steps[0]).toMatchObject({ count: 2, status: 'unknownRecipe' });
        expect(c.rows.map(r => [r.key, r.need])).toEqual([['m:8', 4], ['s:1', 2]]);
        expect(c.resources).toEqual([2, 0, 0, 0]);
    });
});

describe('routesTo 邊界', () => {
    const cost = { dev: [1, 1], screw: [1, 1], items: [] } as const;
    const mk = (gear: number, to: number, star: number | null): AkashiCostBlock =>
        ({ gear, res: [0, 0, 0, 0], stages: [[0, 6, cost]], helpers: [], upgrades: [{ to, star, cost, helpers: [] }] });

    it('A→B→A 循環不會無限遞迴，只攔截當前路徑', () => {
        const blocks = [mk(1, 2, 0), mk(2, 1, 0)];
        expect(routesTo(1, blocks).routes).toEqual([{ start: 1, hops: [] }, { start: 2, hops: [{ to: 1, star: 0 }] }]);
        expect(routesTo(2, blocks).routes).toEqual([{ start: 2, hops: [] }, { start: 1, hops: [{ to: 2, star: 0 }] }]);
    });

    it('同起點、同目標只因子區塊而異的路線去重；產出星級不一致時保留 null 並警告', () => {
        const blocks = [mk(1, 2, 0), mk(1, 2, 3), { ...mk(2, 3, 0), upgrades: [] }];
        const { routes, warnings } = routesTo(2, blocks);
        expect(routes).toEqual([{ start: 2, hops: [] }, { start: 1, hops: [{ to: 2, star: null }] }]);
        expect(warnings).toEqual([{ code: 'starConflict', from: 1, to: 2 }]);
        // 產出星級不明的更新段不猜 ★0：視同缺配方，合計標不完整
        const resolved = resolveSegments({
            route: routes[1], blocks, bodyLevel: 0, endStar: 0, strategy: 'sure6', capOf: () => 6, ownedShips: null, picks: new Map(),
        });
        expect(resolved.segments.find(s => s.kind === 'upgrade')?.status).toBe('unknownRecipe');
        const result = computeCost({ route: routes[1], blocks, resolved, body: { kind: 'assumed', level: 0 }, strategy: 'sure6', inventory: inventory() });
        expect(result.status === 'ok' && result.incomplete).toBe(true);
    });

    it('沒有普通改修配方的目標不列直接升星；星級未載明的跳在排序時以 ★0 計並標記', () => {
        const blocks: AkashiCostBlock[] = [mk(1, 2, null), { gear: 2, res: [0, 0, 0, 0], stages: [], helpers: [], upgrades: [] }];
        const { routes } = routesTo(2, blocks);
        expect(routes).toEqual([{ start: 1, hops: [{ to: 2, star: null }] }]);
        const [r] = rankRoutes(routes, () => ({ kind: 'assumed', level: 0, reason: 'notHeld' }), cap10);
        expect(r).toMatchObject({ starUnknown: true, ops: 11 });
    });
});
