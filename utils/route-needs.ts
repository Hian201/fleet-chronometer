// 常規導航的節點需求：敵制空值對應的制空線，與到達節點需要的索敵值 —— 純函式，無 chrome.*／DOM。
import { ROUTE_NODES } from './route-nodes-data';
import { predictRoutes, type Cond, type MapRules, type RouteFleet, type RoutePath, type Rule } from './route-predict';

/**
 * 制空狀態的門檻（wikiwiki「航空戦」）：己方制空值 ≥ 敵 ×1.5 為航空優勢、≥ 敵 ×3 為制空権確保。
 * 制空值是整數，優勢線取無條件進位。
 */
export function airLines(enemy: number): { superiority: number; supremacy: number } {
    return { superiority: Math.ceil(enemy * 1.5), supremacy: enemy * 3 };
}

export interface NodeAir {
    /** 各編成中最高的敵制空值（要穩定拿到制空狀態，以它為準）。 */
    enemy: number;
    /** 各編成中最低的敵制空值；與 enemy 相同表示只有一種數值。 */
    enemyMin: number;
    superiority: number;
    supremacy: number;
}

/** 節點的敵制空值與制空線；該點沒有敵機（或沒有資料）時為 null。 */
export function nodeAir(map: string, node: string): NodeAir | null {
    const list = ROUTE_NODES[map]?.[node]?.air;
    if (!list?.length) return null;
    const enemy = Math.max(...list);
    return { enemy, enemyMin: Math.min(...list), ...airLines(enemy) };
}

/** 路線上各點的制空需求取最高者（給「到王編成參考」）。沒有任何點有敵機時為 null。 */
export function routeAir(map: string, nodes: readonly string[]): (NodeAir & { node: string }) | null {
    let best: (NodeAir & { node: string }) | null = null;
    for (const node of nodes) {
        const air = nodeAir(map, node);
        if (air && (!best || air.enemy > best.enemy)) best = { ...air, node };
    }
    return best;
}

// ── 索敵 ──────────────────────────────────────────────────────────
/** 規則裡出現過的索敵門檻：分岐點係數 → 門檻值（含下限與「未滿」上限）。 */
export function losThresholds(rules: MapRules | undefined): Map<number, number[]> {
    const out = new Map<number, Set<number>>();
    const cond = (c: Cond): void => {
        if ('los' in c) {
            const set = out.get(c.los.cn) ?? out.set(c.los.cn, new Set()).get(c.los.cn)!;
            if (c.los.min !== undefined) set.add(c.los.min);
            if (c.los.below !== undefined) set.add(c.los.below);
        } else if ('all' in c) c.all.forEach(cond);
        else if ('any' in c) c.any.forEach(cond);
        else if ('not' in c) cond(c.not);
    };
    const walk = (list: readonly Rule[]): void => {
        for (const r of list) {
            if (r.if) cond(r.if);
            if ('then' in r) walk(r.then);
        }
    };
    for (const list of Object.values(rules?.nodes ?? {})) walk(list);
    return new Map([...out].map(([cn, set]) => [cn, [...set].sort((a, b) => a - b)]));
}

export type Reach = 'sure' | 'possible';

/** 航路經過的節點（含出擊點）。 */
export function pathNodes(p: RoutePath): Set<string> {
    const seen = new Set(p.steps.map((s) => s.to));
    for (const s of p.steps) if (s.from) seen.add(s.from);
    return seen;
}

/**
 * 各航路的機率權重：每個分岐點的去向均分（wiki 的偏向比例不一定有數字，這裡一律等分），
 * 所以下游分岔較多的航路不會因為條數多而被高估。
 */
function pathWeights(paths: readonly RoutePath[]): number[] {
    const key = (p: RoutePath, i: number) => p.steps.slice(0, i).map((s) => `${s.from}>${s.to}`).join(' ');
    const next = new Map<string, Set<string>>();
    for (const p of paths) {
        p.steps.forEach((s, i) => {
            const k = key(p, i);
            (next.get(k) ?? next.set(k, new Set()).get(k)!).add(`${s.from}>${s.to}`);
        });
    }
    return paths.map((p) => p.steps.reduce((w, _, i) => w / (next.get(key(p, i))?.size ?? 1), 1));
}

/**
 * 符合 hit 的機率（各分岐去向均分）；能動分岐由玩家選，取最有利的選法。
 * 每種選法（各能動分岐點各選一個出口）只看與它一致的航路（沒經過該分岐點的航路都一致）。
 * 回傳機率與該選法下的航路。
 */
function bestPlan(paths: readonly RoutePath[], hit: (p: RoutePath) => boolean): { share: number; paths: readonly RoutePath[] } {
    if (!paths.length) return { share: 0, paths };
    const options = new Map<string, Set<string>>();
    for (const p of paths) for (const s of p.steps) if (s.kind === 'choice') (options.get(s.from) ?? options.set(s.from, new Set()).get(s.from)!).add(s.to);
    let plans: Map<string, string>[] = [new Map()];
    for (const [node, tos] of options) plans = plans.flatMap((plan) => [...tos].map((to) => new Map([...plan, [node, to]])));
    let best: { share: number; paths: readonly RoutePath[] } = { share: 0, paths: [] };
    for (const plan of plans) {
        const ok = paths.filter((p) => p.steps.every((s) => s.kind !== 'choice' || plan.get(s.from) === s.to));
        if (!ok.length) continue;
        const w = pathWeights(ok);
        const total = w.reduce((a, b) => a + b, 0);
        const got = ok.reduce((a, p, i) => a + (hit(p) ? w[i] : 0), 0);
        // 浮點誤差：全部符合時要剛好是 1（固定到達）
        const share = Math.abs(got - total) < 1e-9 ? 1 : got / total;
        if (share > best.share) best = { share, paths: ok };
    }
    return best;
}

/** 隨機分岐點：從這裡隨機出發的航路有的符合 hit、有的不符合（到不到得了取決於這裡的隨機）。 */
export function randomSplits(paths: readonly RoutePath[], hit: (p: RoutePath) => boolean): string[] {
    const seen = new Map<string, Set<boolean>>();
    for (const p of paths) {
        const h = hit(p);
        for (const s of p.steps) if (s.kind === 'random' && s.from) (seen.get(s.from) ?? seen.set(s.from, new Set()).get(s.from)!).add(h);
    }
    return [...seen].filter(([, v]) => v.size > 1).map(([node]) => node).sort();
}

export interface LosNeed {
    cn: number;
    /** 到達機率最高（最好是固定到達）所需的最低索敵值。 */
    need: number;
    /** 達到 need 時是否固定到達。 */
    reach: Reach;
    /** 索敵達到這個值反而會偏離（規則把高索敵帶往別處）；沒有上限時省略。 */
    below?: number;
    /** 目前艦隊的索敵值（不可考為 null）。 */
    current: number | null;
    /** reach 為 possible 時，決定到不到得了的隨機分岐點；不是隨機造成（去向不可考等）時省略。 */
    random?: string[];
}

/**
 * 以這支艦隊的編成（艦種、航速、裝備不變）只改變索敵值重跑推算。索敵只在規則的門檻上改變結果，
 * 所以只試 0 與各門檻值；hits 給每個鍵一個「航路是否符合」，取到達機率最高的最低索敵值。
 * 不需要索敵也能達到同樣機率的鍵不列。地圖用到多個分岐點係數時，各係數分開試（其餘維持實際值）。
 */
function scanLos<K>(map: string, rules: MapRules | undefined, fleet: RouteFleet, stageId: string | null,
    hits: (paths: readonly RoutePath[]) => Map<K, (p: RoutePath) => boolean>): Map<K, LosNeed[]> {
    const out = new Map<K, LosNeed[]>();
    for (const [cn, thresholds] of losThresholds(rules)) {
        const tries = [0, ...thresholds];
        const probes = tries.map((v) => {
            const probe: RouteFleet = { ships: fleet.ships, los: (c) => c === cn ? v : fleet.los(c) };
            const { paths } = predictRoutes(map, rules, probe, stageId);
            const plans = new Map([...hits(paths)].map(([key, hit]) => [key, { hit, ...bestPlan(paths, hit) }]));
            return plans;
        });
        const keys = new Set(probes.flatMap((r) => [...r.keys()]));
        for (const key of keys) {
            const list = probes.map((r) => r.get(key)?.share ?? 0);
            const best = Math.max(...list);
            const at = list.findIndex((r) => best - r < 1e-9);
            if (at <= 0) continue;
            const drop = list.findIndex((r, i) => i > at && best - r > 1e-9);
            const plan = probes[at].get(key)!;
            const random = best === 1 ? [] : randomSplits(plan.paths, plan.hit);
            const needs = out.get(key) ?? out.set(key, []).get(key)!;
            needs.push({
                cn, need: tries[at], reach: best === 1 ? 'sure' : 'possible', current: fleet.los(cn),
                ...(drop > 0 ? { below: tries[drop] } : {}),
                ...(random.length ? { random } : {}),
            });
        }
    }
    return out;
}

/** 每個節點需要的索敵：經過該點的機率最高（1＝固定到達）所需的最低值。 */
export function losNeeds(map: string, rules: MapRules | undefined, fleet: RouteFleet, stageId: string | null): Map<string, LosNeed[]> {
    return scanLos(map, rules, fleet, stageId, (paths) => {
        const sets = new Map(paths.map((p) => [p, pathNodes(p)]));
        const nodes = new Set([...sets.values()].flatMap((x) => [...x]));
        return new Map([...nodes].map((n) => [n, (p: RoutePath) => sets.get(p)?.has(n) ?? false]));
    });
}

/** 走指定路線需要的索敵（到王編成參考）：hit 判斷一條航路是否符合列出的路線。 */
export function losNeedFor(map: string, rules: MapRules | undefined, fleet: RouteFleet, stageId: string | null,
    hit: (p: RoutePath) => boolean): LosNeed[] {
    return scanLos(map, rules, fleet, stageId, () => new Map([[0, hit]])).get(0) ?? [];
}
