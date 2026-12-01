// 本機條件與來源條件表的比對（純函式，無 chrome.*）。tools/quest-goal/compare.ts 用它產生報告。
//
// 子目標的 key 標籤兩邊寫法可能不同（例：「@56Z」與「@56」），故不比 key：先以完整的正規化條件
// 配對相同子目標（保留重複筆數），剩餘子目標再排序後逐欄比較。陣列順序不同不算差異。
// 任一邊含不支援的事件或篩選欄位時，不得判定一致（防止來源多出未知欄位時誤刪本機覆寫）。
import { GOAL_FILTER_KEYS, type GoalSubgoal, type QuestGoalDef } from './quest-goals';

export const COMPARED_FIELDS: readonly (keyof GoalSubgoal)[] = [
    'event', 'required', 'init', ...GOAL_FILTER_KEYS,
];

/** 欄位正規化：數字陣列排序；條目陣列 [ids, 數量, 排除旗艦?] 與方案物件遞迴正規化後排序。 */
function normalize(value: unknown): unknown {
    if (value === undefined || value === null) return null;
    if (Array.isArray(value)) {
        if (value.every(item => typeof item === 'number')) return [...value].sort((a, b) => a - b);
        return value
            .map(entry => Array.isArray(entry) && Array.isArray(entry[0])
                ? [[...entry[0]].sort((a: number, b: number) => a - b), entry[1], entry[2] === true]
                : normalize(entry))
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    }
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(obj).sort()) {
            const norm = normalize(obj[key]);
            if (norm !== null) out[key] = norm;
        }
        return out;
    }
    return value;
}

function normalizedSubgoal(sub: GoalSubgoal): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const field of COMPARED_FIELDS) out[field] = normalize(sub[field]);
    return out;
}

function sortKey(sub: GoalSubgoal): string {
    return JSON.stringify([
        sub.event, normalize(sub.maparea), normalize(sub.mapcell), normalize(sub.missionId),
        normalize(sub.shipType), normalize(sub.slotitemId), normalize(sub.slotitemType2),
        normalize(sub.times), normalize(sub.anyItem), normalize(sub.materialShipType),
        normalizedSubgoal(sub),
    ]);
}

export interface GoalFieldDiff { subgoal: number; field: string; local: unknown; source: unknown }
export interface GoalCompareResult {
    status: 'same' | 'different' | 'sourceMissing' | 'unsupported';
    /** 子目標數不同時為 true；此時逐欄差異只比到較短的一邊。 */
    countMismatch: boolean;
    diffs: GoalFieldDiff[];
    resetInterval?: { local: number | null; source: number | null };
    unsupported?: { local: boolean; source: boolean };
}

export function compareGoalDefs(local: QuestGoalDef, source: QuestGoalDef | null): GoalCompareResult {
    if (!source) return { status: 'sourceMissing', countMismatch: false, diffs: [] };
    if (!local.supported || !source.supported) {
        return {
            status: 'unsupported',
            countMismatch: local.subgoals.length !== source.subgoals.length,
            diffs: [],
            unsupported: { local: !local.supported, source: !source.supported },
        };
    }
    // 先以完整的正規化條件做 multiset 配對，保留重複筆數，不因同事件子目標順序不同而誤報差異。
    const sourceBySig = new Map<string, GoalSubgoal[]>();
    for (const sub of source.subgoals) {
        const sig = JSON.stringify(normalizedSubgoal(sub));
        const bucket = sourceBySig.get(sig);
        if (bucket) bucket.push(sub); else sourceBySig.set(sig, [sub]);
    }
    const unmatchedLocal: GoalSubgoal[] = [];
    for (const sub of local.subgoals) {
        const sig = JSON.stringify(normalizedSubgoal(sub));
        const bucket = sourceBySig.get(sig);
        if (bucket && bucket.length > 0) bucket.pop();
        else unmatchedLocal.push(sub);
    }
    const unmatchedSource: GoalSubgoal[] = [];
    for (const bucket of sourceBySig.values()) unmatchedSource.push(...bucket);

    const a = unmatchedLocal.sort((x, y) => sortKey(x).localeCompare(sortKey(y)));
    const b = unmatchedSource.sort((x, y) => sortKey(x).localeCompare(sortKey(y)));
    const diffs: GoalFieldDiff[] = [];
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        for (const field of COMPARED_FIELDS) {
            const left = normalize(a[i][field]), right = normalize(b[i][field]);
            if (JSON.stringify(left) !== JSON.stringify(right)) diffs.push({ subgoal: i, field, local: left, source: right });
        }
    }
    const reset = (local.resetInterval ?? null) !== (source.resetInterval ?? null)
        ? { local: local.resetInterval ?? null, source: source.resetInterval ?? null } : undefined;
    const countMismatch = local.subgoals.length !== source.subgoals.length;
    return {
        status: diffs.length || countMismatch || reset ? 'different' : 'same',
        countMismatch, diffs, ...(reset ? { resetInterval: reset } : {}),
    };
}
