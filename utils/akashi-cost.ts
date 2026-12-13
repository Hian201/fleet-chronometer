// 改修試算純函式（不依賴 chrome.*、DOM、state 與 i18n；資料表一律由參數傳入）。
//
// 只回傳代碼（status／reason 字串），可見文案由介面層處理。四個入口各自可單獨測試：
// pickDefaultBody（預設本體）、rankRoutes（路線排序）、resolveSegments（逐段選二番艦組合）、computeCost（步驟與缺口）。
// 路線只由起點與各跳更新目標決定；普通改修與更新各段用哪個子區塊，是路線內的段落選項。
import type { AkashiCostBlock, AkashiCostRef, AkashiCostHelper, AkashiStepCost } from './akashi-cost-data';

/** normal＝全程一般；sure6＝★6 起確實化（含更新）；upgradeOnly＝只有更新確實化；sure＝全程確實化。 */
export type AkashiStrategy = 'normal' | 'sure6' | 'upgradeOnly' | 'sure';
/** 更新目標與產出星級（null＝資料未載明，不猜）。 */
export interface RouteHop { to: number; star: number | null }
/** hops 為空＝直接升星。 */
export interface CostRoute { start: number; hops: readonly RouteHop[] }
/** 裝備的有效改修上限，由介面傳入。 */
export type CapOf = (gear: number) => number;
export interface GearInstance { id: number; mst: number; level: number; locked: boolean | null; inUse: boolean }
export type Res4 = readonly [number, number, number, number];

/** ★6 起確實化的分界：以「改修前的星級」計。 */
const SURE_FROM_STAR = 6;
const DEV_KEY = 'm:7';
const SCREW_KEY = 'm:8';

const routeId = (r: CostRoute): string => `${r.start}>${r.hops.map(h => h.to).join('>')}`;
const refKey = (r: AkashiCostRef): string => `${r[0]}:${r[1]}`;
const compareRef = (a: AkashiCostRef, b: AkashiCostRef): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]);

// ---------------------------------------------------------------------------
// 路線
// ---------------------------------------------------------------------------

export interface RouteWarning { code: 'starConflict'; from: number; to: number }

/**
 * 列出所有終點為 target 的路線（含直接升星與多跳更新）。只攔截當前路徑上的循環，保留其他來源。
 * 同起點、同各跳目標只因子區塊而異的路線視為同一條；同一更新在各子區塊產出星級不同時 star 留 null 並列入 warnings。
 */
export function routesTo(target: number, blocks: readonly AkashiCostBlock[]): { routes: CostRoute[]; warnings: RouteWarning[] } {
    const stars = new Map<string, number | null>();
    const conflicts = new Set<string>();
    const preds = new Map<number, number[]>();
    for (const b of blocks) {
        for (const u of b.upgrades) {
            const k = `${b.gear}>${u.to}`;
            if (!stars.has(k)) {
                stars.set(k, u.star);
                preds.set(u.to, [...(preds.get(u.to) ?? []), b.gear]);
            } else if (stars.get(k) !== u.star) {
                stars.set(k, null);
                conflicts.add(k);
            }
        }
    }
    const used = new Set<string>();
    const collect = (gear: number, path: ReadonlySet<number>): CostRoute[] => {
        const out: CostRoute[] = [];
        for (const from of preds.get(gear) ?? []) {
            if (path.has(from)) continue;
            const k = `${from}>${gear}`;
            if (conflicts.has(k)) used.add(k);
            const hop: RouteHop = { to: gear, star: stars.get(k) ?? null };
            out.push({ start: from, hops: [hop] });
            for (const r of collect(from, new Set(path).add(from))) out.push({ start: r.start, hops: [...r.hops, hop] });
        }
        return out;
    };
    const routes = collect(target, new Set([target]));
    if (blocks.some(b => b.gear === target && b.stages.length > 0)) routes.unshift({ start: target, hops: [] });
    const warnings = [...used].map((k): RouteWarning => {
        const [from, to] = k.split('>').map(Number);
        return { code: 'starConflict', from, to };
    });
    return { routes, warnings };
}

// ---------------------------------------------------------------------------
// 預設本體
// ---------------------------------------------------------------------------

export type BodyPick =
    | { kind: 'held'; instance: GearInstance; reason: 'belowCap' | 'allCapped' | 'highest'; reached?: true }
    | { kind: 'assumed'; level: 0; reason: 'inventoryUnknown' | 'notHeld' };

/**
 * 挑預設本體。improve（直接升星）取未達上限者中星級最高的一件，全部達上限時取最高者並標 reached；
 * upgrade（更新取得）取星級最高者（含 ★MAX，因為更新前必須先改到上限）。
 * 同星級時 ★0 優先留下已鎖定或使用中者，讓可消耗的同型裝備留在材料池；其餘依實例 id 升冪。
 */
export function pickDefaultBody(
    gear: number,
    cap: number,
    purpose: 'improve' | 'upgrade',
    instances: readonly GearInstance[],
    inventoryKnown: boolean,
): BodyPick {
    if (!inventoryKnown) return { kind: 'assumed', level: 0, reason: 'inventoryUnknown' };
    const held = instances.filter(i => i.mst === gear);
    if (held.length === 0) return { kind: 'assumed', level: 0, reason: 'notHeld' };
    const keep = (i: GearInstance): number => (i.level === 0 && (i.locked === true || i.inUse) ? 0 : 1);
    const best = (list: readonly GearInstance[]): GearInstance =>
        [...list].sort((a, b) => b.level - a.level || keep(a) - keep(b) || a.id - b.id)[0];
    if (purpose === 'upgrade') return { kind: 'held', instance: best(held), reason: 'highest' };
    const below = held.filter(i => i.level < cap);
    if (below.length > 0) return { kind: 'held', instance: best(below), reason: 'belowCap' };
    return { kind: 'held', instance: best(held), reason: 'allCapped', reached: true };
}

// ---------------------------------------------------------------------------
// 路線排序
// ---------------------------------------------------------------------------

/** ① 已持有目標可直接升星；② 已持有前身經更新取得；③ 未持有前身但有更新配方；④ 假設已持有目標直接升星。 */
export type RouteCategory = 1 | 2 | 3 | 4;
export interface RankedRoute {
    route: CostRoute;
    category: RouteCategory;
    /** 剩餘改修與更新次數，只用於排序與提示。 */
    ops: number;
    hops: number;
    body: BodyPick;
    /** 某跳產出星級未載明，該跳以 ★0 計。 */
    starUnknown?: true;
    /** 只有排序後的第一條可能非 null：①② 'closest'、③ 'fromScratch'、④ null。 */
    badge: 'closest' | 'fromScratch' | null;
}

const bodyLevelOf = (b: BodyPick): number => (b.kind === 'held' ? b.instance.level : b.level);

/** 依「可執行優先」排序：類別 → 剩餘次數 → 跳數 → 路線識別字串。 */
export function rankRoutes(
    routes: readonly CostRoute[],
    bodyFor: (route: CostRoute) => BodyPick,
    capOf: CapOf,
): RankedRoute[] {
    const ranked = routes.map((route): RankedRoute => {
        const body = bodyFor(route);
        const held = body.kind === 'held';
        let level = bodyLevelOf(body);
        let ops = 0;
        let starUnknown = false;
        if (route.hops.length === 0) ops = Math.max(0, capOf(route.start) - level);
        let gear = route.start;
        for (const hop of route.hops) {
            ops += Math.max(0, capOf(gear) - level) + 1;
            if (hop.star === null) starUnknown = true;
            level = hop.star ?? 0;
            gear = hop.to;
        }
        const category: RouteCategory = route.hops.length === 0 ? (held ? 1 : 4) : held ? 2 : 3;
        return { route, category, ops, hops: route.hops.length, body, ...(starUnknown ? { starUnknown: true as const } : {}), badge: null };
    });
    ranked.sort((a, b) =>
        a.category - b.category || a.ops - b.ops || a.hops - b.hops || (routeId(a.route) < routeId(b.route) ? -1 : routeId(a.route) > routeId(b.route) ? 1 : 0));
    if (ranked.length > 0) ranked[0].badge = ranked[0].category <= 2 ? 'closest' : ranked[0].category === 3 ? 'fromScratch' : null;
    return ranked;
}

// ---------------------------------------------------------------------------
// 單步成本
// ---------------------------------------------------------------------------

/** 單次改修（或單次更新）依策略採用的成本。dev／screw 為 null＝wiki 未記載。 */
export interface UnitCost { sure: boolean; dev: number | null; screw: number | null; items: readonly AkashiCostRef[]; res: Res4 }

function useSure(strategy: AkashiStrategy, kind: 'improve' | 'upgrade', star: number): boolean {
    if (kind === 'upgrade') return strategy !== 'normal';
    return strategy === 'sure' || (strategy === 'sure6' && star >= SURE_FROM_STAR);
}

function unitOf(cost: AkashiStepCost, res: Res4, sure: boolean): UnitCost {
    const i = sure ? 1 : 0;
    return { sure, dev: cost.dev[i], screw: cost.screw[i], items: [...cost.items].sort(compareRef), res };
}

/** 該星級沒有任何配方時回傳 null。 */
function improveUnit(block: AkashiCostBlock, star: number, strategy: AkashiStrategy): UnitCost | null {
    const stage = block.stages.find(([from, to]) => star >= from && star < to);
    return stage ? unitOf(stage[2], block.res, useSure(strategy, 'improve', star)) : null;
}

// 簽章只看實際採用的數值，不看費率種類：一般與確實化數值相同的候選視為同價。
const unitSig = (u: UnitCost): string => `${u.dev}|${u.screw}|${u.items.map(r => r.join(':')).join(',')}|${u.res.join(',')}`;

export interface SegmentCost { dev: number | null; screw: number | null; items: readonly AkashiCostRef[]; res: Res4 }

function totalOf(units: readonly UnitCost[]): SegmentCost {
    let dev: number | null = 0;
    let screw: number | null = 0;
    const res: [number, number, number, number] = [0, 0, 0, 0];
    const items = new Map<string, AkashiCostRef>();
    for (const u of units) {
        dev = dev === null || u.dev === null ? null : dev + u.dev;
        screw = screw === null || u.screw === null ? null : screw + u.screw;
        u.res.forEach((v, i) => { res[i] += v; });
        for (const r of u.items) {
            const prev = items.get(refKey(r));
            items.set(refKey(r), [r[0], r[1], (prev?.[2] ?? 0) + r[2]]);
        }
    }
    return { dev, screw, items: [...items.values()].sort(compareRef), res };
}

/** a 的每個欄位都不多於 b。任一方有未知費率時無法比較，一律回 false。 */
function notMore(a: SegmentCost, b: SegmentCost): boolean {
    if (a.dev === null || b.dev === null || a.screw === null || b.screw === null) return false;
    if (a.dev > b.dev || a.screw > b.screw || a.res.some((v, i) => v > b.res[i])) return false;
    const bq = new Map(b.items.map(r => [refKey(r), r[2]]));
    return a.items.every(r => r[2] <= (bq.get(refKey(r)) ?? 0));
}

// ---------------------------------------------------------------------------
// 分段與二番艦組合
// ---------------------------------------------------------------------------

export interface SegmentCandidate {
    /** 在傳入 blocks 的索引。 */
    block: number;
    /** 更新段才有：block.upgrades 的索引。 */
    upgrade: number | null;
    helpers: readonly AkashiCostHelper[];
}
/** 成本相同的候選合併為一組。 */
export interface SegmentGroup {
    candidates: readonly SegmentCandidate[];
    cost: SegmentCost;
    /** 持有艦清單已載入時，是否至少持有一組候選的二番艦；未載入為 null。 */
    owned: boolean | null;
}
export type SegmentStatus = 'merged' | 'auto' | 'picked' | 'pending' | 'unknownRecipe';
export type AutoReason = 'onlyHeldHelper' | 'cheaper';
export interface ResolvedSegment {
    /** 普通段 `${hopIndex}:${from}-${to}`；更新段 `${hopIndex}:upgrade`。 */
    key: string;
    hopIndex: number;
    /** 本段改修（或被更新）的裝備。 */
    gear: number;
    kind: 'improve' | 'upgrade';
    /** 普通段為星級區間；更新段為更新前的星級（改到上限）與產出星級（未載明以 0 計）。 */
    from: number;
    to: number;
    status: SegmentStatus;
    reason?: AutoReason;
    groups: readonly SegmentGroup[];
    /** groups 的索引；pending 與 unknownRecipe 沒有。 */
    chosen?: number;
    /** 持有艦已載入，但沒有任何一組的二番艦有持有：保留全部組別比較。 */
    missingHelpers?: true;
    /** 持有艦清單未載入，無從判斷持有狀況。 */
    helpersUnknown?: true;
}
export interface ResolveSegmentsInput {
    route: CostRoute;
    blocks: readonly AkashiCostBlock[];
    bodyLevel: number;
    endStar: number;
    strategy: AkashiStrategy;
    capOf: CapOf;
    /** 持有艦的 master id；null＝尚未載入。 */
    ownedShips: ReadonlySet<number> | null;
    /** 玩家的選擇：段 key → 所選組內任一候選的 block 索引（不用組別索引，策略改變後組別順序會變）。 */
    picks: ReadonlyMap<string, number>;
}
export interface ResolveResult { segments: ResolvedSegment[]; pending: string[] }

/** 以該裝備所有子區塊 stages 的邊界聯集，把 [from, to) 切成段。 */
function cutRange(blocks: readonly AkashiCostBlock[], gear: number, from: number, to: number): [number, number][] {
    if (from >= to) return [];
    const cuts = new Set([from, to]);
    for (const b of blocks) {
        if (b.gear !== gear) continue;
        for (const [s, e] of b.stages) for (const v of [s, e]) if (v > from && v < to) cuts.add(v);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    return sorted.slice(1).map((v, i): [number, number] => [sorted[i], v]);
}

/** 依候選的單步成本分組（簽章相同者合併），保留首次出現的順序。 */
function groupCandidates(
    list: readonly { candidate: SegmentCandidate; units: readonly UnitCost[] }[],
    ownedShips: ReadonlySet<number> | null,
): SegmentGroup[] {
    const bySig = new Map<string, { candidates: SegmentCandidate[]; units: readonly UnitCost[] }>();
    for (const { candidate, units } of list) {
        const sig = units.map(unitSig).join(';');
        const g = bySig.get(sig);
        if (g) g.candidates.push(candidate);
        else bySig.set(sig, { candidates: [candidate], units });
    }
    return [...bySig.values()].map(g => ({
        candidates: g.candidates,
        cost: totalOf(g.units),
        owned: ownedShips === null ? null : g.candidates.some(c => c.helpers.some(h => h.ships.length === 0 || h.ships.some(s => ownedShips.has(s)))),
    }));
}

/**
 * 多組時的選擇順序：玩家選擇 → 只剩一組持有二番艦的組合 → 某組每個欄位都不多於其他組。
 * 都不成立才 pending（例如消耗的裝備種類不同，無法比較高低）。今日星期不參與。
 */
function decide(
    key: string,
    groups: readonly SegmentGroup[],
    ownedShips: ReadonlySet<number> | null,
    picks: ReadonlyMap<string, number>,
): Pick<ResolvedSegment, 'status' | 'reason' | 'chosen' | 'missingHelpers' | 'helpersUnknown'> {
    if (groups.length === 1) return { status: 'merged', chosen: 0 };
    const flags: Pick<ResolvedSegment, 'missingHelpers' | 'helpersUnknown'> = {};
    let pool = groups.map((_, i) => i);
    if (ownedShips === null) flags.helpersUnknown = true;
    else {
        const held = pool.filter(i => groups[i].owned);
        if (held.length === 0) flags.missingHelpers = true;
        else pool = held;
    }
    const pick = picks.get(key);
    if (pick !== undefined) {
        const chosen = groups.findIndex(g => g.candidates.some(c => c.block === pick));
        if (chosen >= 0) return { status: 'picked', chosen, ...flags };
    }
    if (pool.length === 1) return { status: 'auto', reason: 'onlyHeldHelper', chosen: pool[0], ...flags };
    const cheapest = pool.find(i => pool.every(j => j === i || notMore(groups[i].cost, groups[j].cost)));
    if (cheapest !== undefined) return { status: 'auto', reason: 'cheaper', chosen: cheapest, ...flags };
    return { status: 'pending', ...flags };
}

/** 依路線展開本次實際會走的星級，逐段決定二番艦組合。 */
export function resolveSegments(input: ResolveSegmentsInput): ResolveResult {
    const { route, blocks, bodyLevel, endStar, strategy, capOf, ownedShips, picks } = input;
    const gears = [route.start, ...route.hops.map(h => h.to)];
    const segments: ResolvedSegment[] = [];
    gears.forEach((gear, hopIndex) => {
        const last = hopIndex === route.hops.length;
        const from = hopIndex === 0 ? bodyLevel : route.hops[hopIndex - 1].star ?? 0;
        const to = last ? endStar : capOf(gear);
        for (const [a, b] of cutRange(blocks, gear, from, to)) {
            const key = `${hopIndex}:${a}-${b}`;
            const list: { candidate: SegmentCandidate; units: UnitCost[] }[] = [];
            blocks.forEach((block, bi) => {
                if (block.gear !== gear || !block.stages.some(([s, e]) => s <= a && b <= e)) return;
                const units: UnitCost[] = [];
                for (let star = a; star < b; star++) units.push(improveUnit(block, star, strategy)!);
                list.push({ candidate: { block: bi, upgrade: null, helpers: block.helpers }, units });
            });
            const base = { key, hopIndex, gear, kind: 'improve' as const, from: a, to: b };
            if (list.length === 0) {
                segments.push({ ...base, status: 'unknownRecipe', groups: [] });
                continue;
            }
            const groups = groupCandidates(list, ownedShips);
            segments.push({ ...base, groups, ...decide(key, groups, ownedShips, picks) });
        }
        if (last) return;
        const hop = route.hops[hopIndex];
        const key = `${hopIndex}:upgrade`;
        const list: { candidate: SegmentCandidate; units: UnitCost[] }[] = [];
        blocks.forEach((block, bi) => {
            if (block.gear !== gear) return;
            block.upgrades.forEach((u, ui) => {
                // 產出星級不同的更新不能合併：路線已載明星級時只取相同者
                if (u.to !== hop.to || (hop.star !== null && u.star !== hop.star)) return;
                list.push({ candidate: { block: bi, upgrade: ui, helpers: u.helpers }, units: [unitOf(u.cost, block.res, useSure(strategy, 'upgrade', to))] });
            });
        });
        const base = { key, hopIndex, gear, kind: 'upgrade' as const, from: to, to: hop.star ?? 0 };
        // 產出星級不明（null 或各子區塊互相衝突）時不猜，整段視同缺配方，合計標不完整
        if (list.length === 0 || hop.star === null) {
            segments.push({ ...base, status: 'unknownRecipe', groups: [] });
            return;
        }
        const groups = groupCandidates(list, ownedShips);
        segments.push({ ...base, groups, ...decide(key, groups, ownedShips, picks) });
    });
    return { segments, pending: segments.filter(s => s.status === 'pending').map(s => s.key) };
}

// ---------------------------------------------------------------------------
// 成本合計與缺口
// ---------------------------------------------------------------------------

export type CostBody = { kind: 'held'; instance: GearInstance } | { kind: 'assumed'; level: number };
export interface CostInventory {
    /** false＝裝備庫或資材尚未載入，所有可用量為不可考。 */
    known: boolean;
    /** api_material id → 數量。 */
    materials: ReadonlyMap<number, number>;
    /** useitem id → 數量。 */
    useitems: ReadonlyMap<number, number>;
    slotItems: readonly GearInstance[];
}
export interface ComputeCostInput {
    route: CostRoute;
    blocks: readonly AkashiCostBlock[];
    /** resolveSegments 的結果，須與本次的路線、策略一致。 */
    resolved: ResolveResult;
    body: CostBody;
    strategy: AkashiStrategy;
    inventory: CostInventory;
}
export interface CostStep {
    kind: 'improve' | 'upgrade';
    hopIndex: number;
    gear: number;
    from: number;
    to: number;
    /** 普通步為次數，更新為 1。 */
    count: number;
    /** 採用的子區塊索引；無配方時為 null。 */
    block: number | null;
    upgrade: number | null;
    /** 單次成本；無配方時為 null。 */
    unit: UnitCost | null;
    /** unknownRecipe＝無配方，或單次成本有未記載的費率（已知部分仍照加）。 */
    status: 'ok' | 'unknownRecipe';
}
export type RowStatus = 'short' | 'unknown' | 'enough';
export interface CostRow {
    /** `${'m'|'u'|'s'}:${id}`；開發資材 'm:7'、改修資材 'm:8'。 */
    key: string;
    kind: 's' | 'u' | 'm';
    id: number;
    need: number;
    avail: number | null;
    /** 缺口（最低為 0）；不可考為 null。 */
    gap: number | null;
    status: RowStatus;
}
export interface StartBodyRow {
    mst: number;
    assumedLevel: number;
    /** 含鎖定與使用中。 */
    heldCount: number;
    heldMax: number | null;
    status: RowStatus;
}
export interface CostOk {
    status: 'ok';
    steps: CostStep[];
    rows: CostRow[];
    /** 燃、彈、鋼、鋁。 */
    resources: Res4;
    startBody?: StartBodyRow;
    /** 有無配方或未記載費率的步驟，合計只含已知部分。 */
    incomplete: boolean;
    reached: boolean;
    shortCount: number;
}
export type CostResult = { status: 'pending'; pending: readonly string[] } | CostOk;

const stepSig = (s: CostStep): string => `${s.kind}|${s.hopIndex}|${s.block}|${s.status}|${s.unit?.sure}|${s.unit ? unitSig(s.unit) : ''}`;

/** 把各段選定的組合展開成步驟：相鄰且子區塊、費率、消耗完全相同的普通步合併，更新獨立一步。 */
function expandSteps(blocks: readonly AkashiCostBlock[], resolved: ResolveResult, strategy: AkashiStrategy): CostStep[] {
    const steps: CostStep[] = [];
    for (const seg of resolved.segments) {
        const base = { kind: seg.kind, hopIndex: seg.hopIndex, gear: seg.gear };
        const cand = seg.chosen === undefined ? undefined : seg.groups[seg.chosen].candidates[0];
        if (!cand) {
            steps.push({ ...base, from: seg.from, to: seg.to, count: seg.kind === 'improve' ? seg.to - seg.from : 1, block: null, upgrade: null, unit: null, status: 'unknownRecipe' });
            continue;
        }
        const block = blocks[cand.block];
        if (seg.kind === 'upgrade') {
            const unit = unitOf(block.upgrades[cand.upgrade!].cost, block.res, useSure(strategy, 'upgrade', seg.from));
            steps.push({ ...base, from: seg.from, to: seg.to, count: 1, block: cand.block, upgrade: cand.upgrade, unit, status: unit.dev === null || unit.screw === null ? 'unknownRecipe' : 'ok' });
            continue;
        }
        for (let star = seg.from; star < seg.to; star++) {
            const unit = improveUnit(block, star, strategy);
            const step: CostStep = { ...base, from: star, to: star + 1, count: 1, block: cand.block, upgrade: null, unit, status: !unit || unit.dev === null || unit.screw === null ? 'unknownRecipe' : 'ok' };
            const prev = steps[steps.length - 1];
            if (prev && prev.kind === 'improve' && prev.to === star && stepSig(prev) === stepSig(step)) {
                prev.to = star + 1;
                prev.count++;
            } else steps.push(step);
        }
    }
    return steps;
}

const ROW_KIND_ORDER: Record<'m' | 'u' | 's', number> = { m: 0, u: 1, s: 2 };
// 開發資材 m:7、改修資材 m:8 固定排在其他資材之前，方便對帳。
const rowRank = (key: string): number => (key === DEV_KEY ? 0 : key === SCREW_KEY ? 1 : 2);
const compareRows = (
    [ka, a]: readonly [string, { kind: 's' | 'u' | 'm'; id: number }],
    [kb, b]: readonly [string, { kind: 's' | 'u' | 'm'; id: number }],
): number => rowRank(ka) - rowRank(kb) || ROW_KIND_ORDER[a.kind] - ROW_KIND_ORDER[b.kind] || a.id - b.id;

/** 逐步加總：dev／screw 只加已知的費率（unknown 旗標另記），資材為各步 res×count，items 未合併。 */
function tallySteps(steps: readonly CostStep[]) {
    let dev = 0;
    let screw = 0;
    let devUnknown = false;
    let screwUnknown = false;
    let incomplete = false;
    const resources: [number, number, number, number] = [0, 0, 0, 0];
    const items: AkashiCostRef[] = [];
    for (const s of steps) {
        if (s.status === 'unknownRecipe') incomplete = true;
        if (!s.unit) continue;
        if (s.unit.dev !== null) dev += s.unit.dev * s.count;
        else devUnknown = true;
        if (s.unit.screw !== null) screw += s.unit.screw * s.count;
        else screwUnknown = true;
        s.unit.res.forEach((v, i) => { resources[i] += v * s.count; });
        for (const r of s.unit.items) items.push([r[0], r[1], r[2] * s.count]);
    }
    return { dev, screw, devUnknown, screwUnknown, incomplete, resources, items };
}

/**
 * 起始本體與裝備可用量的判定，主線與自製共用，兩邊的可用量規則必須一致：
 * 排除本體實例、起始本體同型預留、鎖定不明時為不可考。
 */
function poolRules(route: CostRoute, body: CostBody, inventory: CostInventory): {
    startBody?: StartBodyRow;
    availOf: (kind: 's' | 'u' | 'm', id: number) => number | null;
} {
    // 起始本體：假設本體不占用庫存，列出玩家手上有沒有可充當的實例。
    let startBody: StartBodyRow | undefined;
    let reserveFromPool = false;
    if (body.kind === 'assumed') {
        const same = inventory.slotItems.filter(i => i.mst === route.start);
        const heldMax = same.length > 0 ? Math.max(...same.map(i => i.level)) : null;
        const status: RowStatus = !inventory.known ? 'unknown' : same.length === 0 || heldMax! < body.level ? 'short' : 'enough';
        startBody = { mst: route.start, assumedLevel: body.level, heldCount: same.length, heldMax, status };
        // 同型供需重疊：能充當本體的實例若全在消耗池內（未鎖定、未使用的 ★0），本體就要從池內扣一件。
        const inPool = (i: GearInstance): boolean => i.level === 0 && !i.inUse && i.locked === false;
        reserveFromPool = status === 'enough' && !same.some(i => i.level >= body.level && !inPool(i));
    }
    const bodyId = body.kind === 'held' ? body.instance.id : null;
    const availOf = (kind: 's' | 'u' | 'm', id: number): number | null => {
        if (!inventory.known) return null;
        if (kind === 'm') return inventory.materials.get(id) ?? 0;
        if (kind === 'u') return inventory.useitems.get(id) ?? 0;
        const pool = inventory.slotItems.filter(i => i.mst === id && i.level === 0 && !i.inUse && i.id !== bodyId);
        if (pool.some(i => i.locked === null)) return null;
        const count = pool.filter(i => i.locked === false).length - (reserveFromPool && id === route.start ? 1 : 0);
        return Math.max(0, count);
    };
    return { startBody, availOf };
}

export function computeCost(input: ComputeCostInput): CostResult {
    const { route, blocks, resolved, body, strategy, inventory } = input;
    if (resolved.pending.length > 0) return { status: 'pending', pending: resolved.pending };

    const steps = expandSteps(blocks, resolved, strategy);
    const need = new Map<string, { kind: 's' | 'u' | 'm'; id: number; need: number }>();
    const add = (kind: 's' | 'u' | 'm', id: number, n: number): void => {
        if (n <= 0) return;
        const key = `${kind}:${id}`;
        const row = need.get(key);
        if (row) row.need += n;
        else need.set(key, { kind, id, need: n });
    };
    const tally = tallySteps(steps);
    const { incomplete, resources } = tally;
    add('m', 7, tally.dev);
    add('m', 8, tally.screw);
    for (const r of tally.items.sort(compareRef)) add(r[0], r[1], r[2]);

    const { startBody, availOf } = poolRules(route, body, inventory);
    const rows: CostRow[] = [...need.entries()]
        .sort(compareRows)
        .map(([key, r]) => {
            const avail = availOf(r.kind, r.id);
            const gap = avail === null ? null : Math.max(0, r.need - avail);
            return { key, kind: r.kind, id: r.id, need: r.need, avail, gap, status: gap === null ? 'unknown' : gap > 0 ? 'short' : 'enough' };
        });

    const shortCount = rows.filter(r => r.status === 'short').length + (startBody?.status === 'short' ? 1 : 0);
    return {
        status: 'ok',
        steps,
        rows,
        resources,
        ...(startBody ? { startBody } : {}),
        incomplete,
        reached: steps.length === 0 && body.kind === 'held',
        shortCount,
    };
}

// ---------------------------------------------------------------------------
// 一層自製
// ---------------------------------------------------------------------------

/**
 * 製作一件 ★0 目標裝備的配方：本體 start 的 ★0 → 普通改修到上限 → 一次更新。
 * 帶星或星級未載明的更新不能當消耗材料，不產生配方。
 */
export interface MakeRecipe {
    /** 本體型號（★0）。 */
    start: number;
    route: CostRoute;
    resolved: ResolveResult;
    /** 單件步驟。 */
    steps: CostStep[];
    /** 單件合計：items 已含本體 ['s', start, 1]；dev／screw 有未載明費率時為 null。 */
    unit: SegmentCost;
    /** 有無配方或未記載費率的步驟。 */
    incomplete: boolean;
}

const mergeRefs = (refs: readonly AkashiCostRef[]): AkashiCostRef[] => {
    const merged = new Map<string, AkashiCostRef>();
    for (const r of refs) merged.set(refKey(r), [r[0], r[1], (merged.get(refKey(r))?.[2] ?? 0) + r[2]]);
    return [...merged.values()].sort(compareRef);
};

/** 依本體型號遞增列出目標 gear 的一跳配方。二番艦組合仍待選時該配方不列入（不替玩家猜）。 */
export function makeRecipes(
    gear: number,
    blocks: readonly AkashiCostBlock[],
    strategy: AkashiStrategy,
    capOf: CapOf,
    ownedShips: ReadonlySet<number> | null,
): MakeRecipe[] {
    const out: MakeRecipe[] = [];
    for (const route of routesTo(gear, blocks).routes) {
        if (route.hops.length !== 1 || route.hops[0].star !== 0) continue;
        const resolved = resolveSegments({ route, blocks, bodyLevel: 0, endStar: 0, strategy, capOf, ownedShips, picks: new Map() });
        if (resolved.pending.length > 0) continue;
        const steps = expandSteps(blocks, resolved, strategy);
        const t = tallySteps(steps);
        const unit: SegmentCost = {
            dev: t.devUnknown ? null : t.dev,
            screw: t.screwUnknown ? null : t.screw,
            items: mergeRefs([...t.items, ['s', route.start, 1]]),
            res: t.resources,
        };
        out.push({ start: route.start, route, resolved, steps, unit, incomplete: t.incomplete });
    }
    return out.sort((a, b) => a.start - b.start);
}

export type MadeRowStatus = RowStatus | 'make';
export interface MadeRow {
    key: string;
    kind: 's' | 'u' | 'm';
    id: number;
    /** 主線＋自製。 */
    need: number;
    main: number;
    made: number;
    /** 待製作件數（只有被選為自製的裝備列）。 */
    make: number;
    avail: number | null;
    /** 扣掉可用量與待製作件數後的缺口；不可考為 null。 */
    gap: number | null;
    status: MadeRowStatus;
}
export interface MakePlan {
    gear: number;
    count: number;
    recipe: MakeRecipe;
    /** 單件合計 × count。 */
    total: SegmentCost;
}
export interface SelfMadeResult {
    rows: MadeRow[];
    /** 主線＋自製。 */
    resources: Res4;
    plans: MakePlan[];
    incomplete: boolean;
    shortCount: number;
}
export interface SelfMadeOptions { capOf: CapOf; ownedShips: ReadonlySet<number> | null }

/** 主線直接缺少且數量確定的裝備列：只有這些能自製。 */
const directShort = (cost: CostOk): (CostRow & { gap: number })[] =>
    cost.rows.filter((r): r is CostRow & { gap: number } => r.kind === 's' && r.status === 'short' && r.gap !== null && r.gap > 0);

/** 介面用：可自製的裝備 → 配方清單（沒有配方的不列）。 */
export function makeOptions(input: ComputeCostInput, cost: CostOk, opts: SelfMadeOptions): Map<number, MakeRecipe[]> {
    const out = new Map<number, MakeRecipe[]>();
    for (const row of directShort(cost)) {
        const recipes = makeRecipes(row.id, input.blocks, input.strategy, opts.capOf, opts.ownedShips);
        if (recipes.length > 0) out.set(row.id, recipes);
    }
    return out;
}

/**
 * 假設性重算：主線需求不動，被選為自製的缺件（件數＝主線缺口）以單件配方展開，追加量併入需求後與主線共用同一份可用量。
 * 各列的下層需求先加總再扣可用量，同一件不重扣；子材料不足只列缺口，不再展開。
 * picks：裝備型號 → 選用配方的本體型號；該列不再短缺或配方已不存在時忽略。
 */
export function applySelfMade(input: ComputeCostInput, cost: CostOk, picks: ReadonlyMap<number, number>, opts: SelfMadeOptions): SelfMadeResult {
    const plans: MakePlan[] = [];
    for (const row of directShort(cost)) {
        const start = picks.get(row.id);
        if (start === undefined) continue;
        const recipe = makeRecipes(row.id, input.blocks, input.strategy, opts.capOf, opts.ownedShips).find(r => r.start === start);
        if (!recipe) continue;
        const { unit } = recipe;
        const n = row.gap;
        plans.push({
            gear: row.id,
            count: n,
            recipe,
            total: {
                dev: unit.dev === null ? null : unit.dev * n,
                screw: unit.screw === null ? null : unit.screw * n,
                items: unit.items.map((r): AkashiCostRef => [r[0], r[1], r[2] * n]),
                res: unit.res.map(v => v * n) as unknown as Res4,
            },
        });
    }

    const rows = new Map<string, { kind: 's' | 'u' | 'm'; id: number; main: number; made: number; make: number }>();
    const slot = (kind: 's' | 'u' | 'm', id: number) => {
        const key = `${kind}:${id}`;
        if (!rows.has(key)) rows.set(key, { kind, id, main: 0, made: 0, make: 0 });
        return rows.get(key)!;
    };
    for (const r of cost.rows) slot(r.kind, r.id).main = r.need;
    const resources: [number, number, number, number] = [...cost.resources];
    let incomplete = cost.incomplete;
    for (const plan of plans) {
        slot('s', plan.gear).make += plan.count;
        // dev／screw 的未知費率不併入（已知部分照加），與主線一致；未知時 incomplete 已為 true
        const t = tallySteps(plan.recipe.steps);
        if (t.dev > 0) slot('m', 7).made += t.dev * plan.count;
        if (t.screw > 0) slot('m', 8).made += t.screw * plan.count;
        for (const r of plan.recipe.unit.items) slot(r[0], r[1]).made += r[2] * plan.count;
        plan.recipe.unit.res.forEach((v, i) => { resources[i] += v * plan.count; });
        if (plan.recipe.incomplete) incomplete = true;
    }

    const { availOf } = poolRules(input.route, input.body, input.inventory);
    const merged: MadeRow[] = [...rows.entries()]
        .sort(compareRows)
        .map(([key, r]) => {
            const need = r.main + r.made;
            const avail = availOf(r.kind, r.id);
            const gap = avail === null ? null : Math.max(0, need - avail - r.make);
            const status: MadeRowStatus = gap === null ? 'unknown' : gap > 0 ? 'short' : r.make > 0 ? 'make' : 'enough';
            return { key, kind: r.kind, id: r.id, need, main: r.main, made: r.made, make: r.make, avail, gap, status };
        });
    const shortCount = merged.filter(r => r.status === 'short').length + (cost.startBody?.status === 'short' ? 1 : 0);
    return { rows: merged, resources, plans, incomplete, shortCount };
}
