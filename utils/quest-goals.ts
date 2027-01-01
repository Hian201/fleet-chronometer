// 任務進度條件的解讀與比對（純函式，無 chrome.*／DOM，node 可測）。
//
// 條件表 QUEST_GOAL_RAW 由 tools/quest-goal/generate.py 產生。每個任務有一到多個子目標；子目標的
// key 是計數事件（fuzzy 任務為「事件@標籤」），值是篩選條件與 required。語意依來源文件：
//   - 艦娘 id 表示「此改造階段以後」：艦隊中的艦以「自身＋所有改造前身」的 id 集合比對。
//   - escortshipId 的各條目 OR、escortshipIdAll 的各條目 AND；escortshiptype／escortshipclass 各條目 AND。
//     條目為 [ids, 數量, 排除旗艦?]，第三項缺席時旗艦也計入數量。
//   - mapcell 是進入該節點的 edge 編號，maparea 是 area*10+no。
//   - fleetlimit 為艦隊艘數上限；banshiptype 為不可編入的艦種。
//   - secondshiptype 為第二艦的艦種；fastOnly 要求全艦航速（api_soku，含裝備加成）10 以上，航速不可考時不計入。
//   - missionId 是產生器依 start2 樣本把遠征名稱換成的遠征 id。
//   - 工廠類事件的計數單位見 factoryGains()。destory_item（來源原文拼法）的 times 按次計，
//     slotitemType2（裝備 api_type[2]）／slotitemId 按廢棄件數計，anyItem（本專案的任務達成條件表用）不限裝備按件數計；materialShipType 是近代化改修
//     素材艦的艦種，至少 materialShipMinCount（預設 3）艘才算一次。
// 認不得的篩選欄位不可默默忽略（會讓條件消失而多算），故整個任務標為不支援。
import { QUEST_GOAL_RAW } from './quest-goal-data';
import { QUEST_GOAL_LOCAL } from './quest-goal-local';
import { questPrepDef } from './quest-prep';
import { questCatalogIdentity, questTitleKey } from './quest-identity';
import type { QuestGoal } from './quest-progress';
import { DAY_MS } from './date-format';

/** 工廠、補給入渠與近代化改修的計數事件。 */
export const FACTORY_GOAL_EVENTS = new Set([
    'supply', 'repair', 'create_item', 'create_ship', 'destroy_ship', 'destory_item', 'remodel_item', 'remodel_ship',
]);

/** 本專案目前會產生的計數事件：出擊、演習、遠征與工廠類。 */
export const SUPPORTED_GOAL_EVENTS = new Set([
    'sally', 'battle', 'battle_win', 'battle_rank_s',
    'battle_boss', 'battle_boss_win', 'battle_boss_win_rank_a', 'battle_boss_win_rank_s',
    'reach_mapcell', 'sinking',
    'practice', 'practice_win', 'practice_win_a', 'practice_win_s',
    'mission_success',
    ...FACTORY_GOAL_EVENTS,
]);

/** 擊沉計數只看這些敵艦種（輕空母、正規空母、潛水艦、補給艦）。 */
export const SINKING_SHIP_TYPES = [7, 11, 13, 15];

export type IdEntry = readonly [readonly number[], number, boolean?];

/** 單一編成方案可用的篩選條件（用於子目標頂層共同條件，以及 fleetAny 的各替代方案）。 */
export interface FleetBranch {
    deck?: number;
    flagshipId?: readonly number[];
    secondshipId?: readonly number[];
    escortshipId?: readonly IdEntry[];
    escortshipIdAll?: readonly IdEntry[];
    flagshiptype?: readonly number[];
    secondshiptype?: readonly number[];
    escortshiptype?: readonly IdEntry[];
    flagshipclass?: readonly number[];
    secondshipclass?: readonly number[];
    escortshipclass?: readonly IdEntry[];
    fleetlimit?: number;
    /** 固定總艦數（例：B138 五艘方案或六艘方案，無自由位）。 */
    fleetExact?: number;
    banshiptype?: readonly number[];
    /** 全艦高速。 */
    fastOnly?: true;
}

export interface GoalSubgoal extends FleetBranch {
    key: string;
    event: string;
    required: number;
    init: number;
    maparea?: readonly number[];
    mapcell?: readonly number[];
    shipType?: readonly number[];
    /** 任一完整編成方案成立即可（與子目標頂層共同條件採 AND）。 */
    fleetAny?: readonly FleetBranch[];
    missionId?: readonly number[];
    times?: readonly number[];
    slotitemType2?: readonly number[];
    slotitemId?: readonly number[];
    anyItem?: boolean;
    materialShipType?: readonly number[];
    materialShipMinCount?: number;
}

export interface QuestGoalDef {
    no: number;
    /** 1＝子目標計數每日（05:00 JST）歸零，用於「本日中」的單發任務。 */
    resetInterval?: number;
    subgoals: GoalSubgoal[];
    /** 所有子目標的事件與篩選欄位都認得，且事件已支援。 */
    supported: boolean;
    /** 領取當下還要維持指定裝備或編成（見 LocalQuestGoal.claimCheck）。 */
    claimCheck?: true;
}

const FLEET_BRANCH_KEYS: readonly (keyof FleetBranch)[] = [
    'deck', 'flagshipId', 'secondshipId', 'escortshipId', 'escortshipIdAll',
    'flagshiptype', 'secondshiptype', 'escortshiptype', 'flagshipclass', 'secondshipclass', 'escortshipclass',
    'fleetlimit', 'fleetExact', 'banshiptype', 'fastOnly',
];
const FLEET_BRANCH_KEY_SET = new Set<string>(FLEET_BRANCH_KEYS);

/** 解析器與比對器共用的子目標篩選欄位清單。 */
export const GOAL_FILTER_KEYS: readonly (keyof GoalSubgoal)[] = [
    'maparea', 'mapcell', 'shipType', ...FLEET_BRANCH_KEYS, 'fleetAny', 'missionId',
    'times', 'slotitemType2', 'slotitemId', 'anyItem', 'materialShipType', 'materialShipMinCount',
];
const FILTER_KEYS = new Set<string>(GOAL_FILTER_KEYS);
// 廢棄裝備的子目標必須恰好帶一種計數單位：來源每次廢棄分別送出「按次」「按類別件數」「按裝備件數」
// 三種事件，不帶或同時帶兩種的子目標語意不明（前者會三重計數，後者永遠不符），不支援。
const SCRAP_UNITS = ['times', 'slotitemType2', 'slotitemId', 'anyItem'] as const;
const QUEST_KEYS = new Set(['type', 'fuzzy', 'resetInterval']);
const SUBGOAL_META = new Set(['required', 'init']);

export function parseGoalDef(no: number, raw: Record<string, unknown>): QuestGoalDef {
    const fuzzy = raw.fuzzy === true;
    let supported = true;
    const subgoals: GoalSubgoal[] = [];
    for (const [key, value] of Object.entries(raw)) {
        if (QUEST_KEYS.has(key)) continue;
        if (!value || typeof value !== 'object') { supported = false; continue; }
        const fields = value as Record<string, unknown>;
        // 非 fuzzy 任務只有與事件同名的 key 會被計數。
        const event = fuzzy ? key.split('@')[0] : key;
        if (!fuzzy && key.includes('@')) supported = false;
        if (!SUPPORTED_GOAL_EVENTS.has(event)) supported = false;
        for (const field of Object.keys(fields)) {
            if (!FILTER_KEYS.has(field) && !SUBGOAL_META.has(field)) supported = false;
        }
        if (fields.fleetAny !== undefined) {
            if (!Array.isArray(fields.fleetAny) || !fields.fleetAny.length) {
                supported = false;
            } else {
                for (const branch of fields.fleetAny) {
                    if (!branch || typeof branch !== 'object' || Array.isArray(branch)) { supported = false; continue; }
                    const bKeys = Object.keys(branch as Record<string, unknown>);
                    if (!bKeys.length || bKeys.some(k => !FLEET_BRANCH_KEY_SET.has(k))) supported = false;
                }
            }
        }
        if (event === 'destory_item' && SCRAP_UNITS.filter(unit => fields[unit] !== undefined).length !== 1) supported = false;
        subgoals.push({
            ...(fields as Partial<GoalSubgoal>),
            key, event,
            required: Number(fields.required) || 0,
            init: Number(fields.init) || 0,
        });
    }
    if (!subgoals.length || subgoals.some(sub => sub.required <= 0)) supported = false;
    const resetInterval = typeof raw.resetInterval === 'number' ? raw.resetInterval : undefined;
    return { no, subgoals, supported, ...(resetInterval ? { resetInterval } : {}) };
}

const cache = new Map<number, QuestGoalDef | null>();

const localCache = new Map<number, QuestGoalDef>();

/** 來源條件表的定義（不含本機條件與身分核對）；比對工具與測試用。 */
export function questGoalDef(no: number): QuestGoalDef | null {
    if (cache.has(no)) return cache.get(no)!;
    const raw = QUEST_GOAL_RAW[String(no)];
    const def = raw ? parseGoalDef(no, raw) : null;
    cache.set(no, def);
    return def;
}

export function localQuestGoalDef(no: number): QuestGoalDef | null {
    const local = QUEST_GOAL_LOCAL[no];
    if (!local) return null;
    let def = localCache.get(no);
    if (!def) { def = { ...parseGoalDef(no, local.goal), ...(local.claimCheck ? { claimCheck: true } : {}) }; localCache.set(no, def); }
    return def;
}

const prepCache = new Map<number, QuestGoalDef | null>();

/** 任務達成條件表（quest-prep.ts）裡的廢棄條件；來源條件表沒收錄的裝備準備任務靠它計數。 */
export function prepScrapGoalDef(no: number): QuestGoalDef | null {
    if (prepCache.has(no)) return prepCache.get(no)!;
    const scrap = questPrepDef(no)?.scrap;
    const def = scrap ? parseGoalDef(no, scrap) : null;
    prepCache.set(no, def);
    return def;
}

/**
 * 判定用的條件，依序：
 *   1. 本機條件，且撰寫時對照的標題與遊戲即時標題相同（新活動任務即使目錄未收錄也能用）。
 *   2. 即時標題與目錄不同（營運重用編號的新任務）：舊條件不適用，回傳 null。
 *   3. 來源條件表，沒有時用任務達成條件表的廢棄條件。
 * 沒有即時標題時（例：尚未收到 questlist）無從核對，依 1→3 的順序採用。
 */
export function questGoalFor(no: number, liveTitle: string | undefined): QuestGoalDef | null {
    const local = QUEST_GOAL_LOCAL[no];
    if (local && (!liveTitle || questTitleKey(local.title) === questTitleKey(liveTitle))) return localQuestGoalDef(no);
    if (questCatalogIdentity(no, liveTitle) === 'mismatch') return null;
    return questGoalDef(no) ?? prepScrapGoalDef(no);
}

// ── 比對 ──────────────────────────────────────────────────────────────

/** 艦隊事實：每艘依編成順序，countsAs＝自身與所有改造前身的 master id。 */
export interface FleetFacts {
    countsAs: readonly (readonly number[])[];
    stype: readonly number[];
    ctype: readonly number[];
    /** 艦隊編號（1 起算）；未知時為 null 或省略。 */
    deck?: number | null;
    /** 每艘的航速（api_soku）；不可考時為 null 或省略。 */
    soku?: readonly number[] | null;
}

export type FleetReason = 'deck' | 'flagship' | 'escort' | 'fleetSize' | 'banned' | 'slow';

export type FleetCheckKind =
    | 'deck' | 'flagshipId' | 'secondshipId' | 'escortshipId' | 'escortshipIdAll' | 'flagshiptype' | 'escortshiptype'
    | 'secondshiptype' | 'flagshipclass' | 'secondshipclass' | 'escortshipclass' | 'fleetlimit' | 'fleetExact' | 'banshiptype' | 'fastOnly';

/** 單條編成條件的求值結果（戰鬥判定、情報總括與面板進度分頁共用）。 */
export interface FleetCheckItem {
    kind: FleetCheckKind;
    ids: number[];
    min?: number;
    ignoreFlagship?: boolean;
    limit?: number;
    exact?: number;
    deck?: number;
    ok: boolean;
    hits: number[];
}

export interface FleetBranchEval {
    ok: boolean;
    reason: FleetReason | null;
    checks: FleetCheckItem[];
}

export interface FleetEvalResult {
    ok: boolean;
    reason: FleetReason | null;
    /** 子目標頂層的共同編成條件檢查結果。 */
    checks: FleetCheckItem[];
    /** fleetAny 各替代方案的檢查結果；無多分支時省略。 */
    branches?: FleetBranchEval[];
    /** 第一個成立方案的索引；無一成立時為 null。 */
    matchedBranch?: number | null;
    /** 最適合窄面板呈現的方案索引（已成立方案優先，否則取最接近成立者）。 */
    closestBranch?: number;
}

/** api_soku：5 低速、10 高速、15 高速＋、20 最速。 */
const FAST_SOKU = 10;

const countsAsAny = (ids: readonly number[] | undefined, goal: readonly number[]) => (ids ?? []).some(id => goal.includes(id));

function entryCount<T>(values: readonly T[], [goal, , ignoreFlagship]: IdEntry, match: (value: T, goal: readonly number[]) => boolean): number {
    return (ignoreFlagship ? values.slice(1) : values).filter(value => match(value, goal)).length;
}

export function idEntryHolds(entry: IdEntry, fleet: FleetFacts): boolean {
    return entryCount(fleet.countsAs, entry, countsAsAny) >= entry[1];
}

function numberEntryHolds(entry: IdEntry, values: readonly number[]): boolean {
    return entryCount(values, entry, (value, goal) => goal.includes(value)) >= entry[1];
}

function evaluateBranch(branch: FleetBranch, fleet: FleetFacts, masters?: readonly number[]): FleetBranchEval {
    const checks: FleetCheckItem[] = [];
    let reason: FleetReason | null = null;
    const note = (fail: FleetReason) => { if (reason === null) reason = fail; };
    const hitsBy = (match: (index: number) => boolean, skipFlagship = false): number[] => {
        if (!masters) return [];
        const out: number[] = [];
        for (let i = skipFlagship ? 1 : 0; i < masters.length; i++) if (match(i)) out.push(masters[i]);
        return out;
    };

    if (branch.deck !== undefined) {
        const ok = fleet.deck === branch.deck;
        if (!ok) note('deck');
        checks.push({ kind: 'deck', ids: [], deck: branch.deck, ok, hits: [] });
    }
    if (branch.flagshipId) {
        const ok = countsAsAny(fleet.countsAs[0], branch.flagshipId);
        if (!ok) note('flagship');
        checks.push({ kind: 'flagshipId', ids: [...branch.flagshipId], ok, hits: masters ? masters.slice(0, 1) : [] });
    }
    if (branch.flagshiptype) {
        const ok = branch.flagshiptype.includes(fleet.stype[0] ?? -1);
        if (!ok) note('flagship');
        checks.push({ kind: 'flagshiptype', ids: [...branch.flagshiptype], ok, hits: masters ? masters.slice(0, 1) : [] });
    }
    if (branch.flagshipclass) {
        const ok = branch.flagshipclass.includes(fleet.ctype[0] ?? -1);
        if (!ok) note('flagship');
        checks.push({ kind: 'flagshipclass', ids: [...branch.flagshipclass], ok, hits: masters ? masters.slice(0, 1) : [] });
    }
    if (branch.secondshipId) {
        const ok = countsAsAny(fleet.countsAs[1], branch.secondshipId);
        if (!ok) note('escort');
        checks.push({ kind: 'secondshipId', ids: [...branch.secondshipId], ok, hits: masters ? masters.slice(1, 2) : [] });
    }
    if (branch.secondshiptype) {
        const ok = branch.secondshiptype.includes(fleet.stype[1] ?? -1);
        if (!ok) note('escort');
        checks.push({ kind: 'secondshiptype', ids: [...branch.secondshiptype], ok, hits: masters ? masters.slice(1, 2) : [] });
    }
    if (branch.secondshipclass) {
        const ok = branch.secondshipclass.includes(fleet.ctype[1] ?? -1);
        if (!ok) note('escort');
        checks.push({ kind: 'secondshipclass', ids: [...branch.secondshipclass], ok, hits: masters ? masters.slice(1, 2) : [] });
    }
    if (branch.escortshipId?.length) {
        const anyOk = branch.escortshipId.some(entry => idEntryHolds(entry, fleet));
        if (!anyOk) note('escort');
        for (const entry of branch.escortshipId) {
            checks.push({
                kind: 'escortshipId', ids: [...entry[0]], min: entry[1], ignoreFlagship: entry[2] === true,
                ok: idEntryHolds(entry, fleet),
                hits: hitsBy(i => countsAsAny(fleet.countsAs[i], entry[0]), entry[2] === true),
            });
        }
    }
    if (branch.escortshipIdAll?.length) {
        for (const entry of branch.escortshipIdAll) {
            const ok = idEntryHolds(entry, fleet);
            if (!ok) note('escort');
            checks.push({
                kind: 'escortshipIdAll', ids: [...entry[0]], min: entry[1], ignoreFlagship: entry[2] === true,
                ok,
                hits: hitsBy(i => countsAsAny(fleet.countsAs[i], entry[0]), entry[2] === true),
            });
        }
    }
    if (branch.escortshiptype?.length) {
        for (const entry of branch.escortshiptype) {
            const ok = numberEntryHolds(entry, fleet.stype);
            if (!ok) note('escort');
            checks.push({
                kind: 'escortshiptype', ids: [...entry[0]], min: entry[1], ignoreFlagship: entry[2] === true,
                ok,
                hits: hitsBy(i => entry[0].includes(fleet.stype[i]), entry[2] === true),
            });
        }
    }
    if (branch.escortshipclass?.length) {
        for (const entry of branch.escortshipclass) {
            const ok = numberEntryHolds(entry, fleet.ctype);
            if (!ok) note('escort');
            checks.push({
                kind: 'escortshipclass', ids: [...entry[0]], min: entry[1], ignoreFlagship: entry[2] === true,
                ok,
                hits: hitsBy(i => entry[0].includes(fleet.ctype[i]), entry[2] === true),
            });
        }
    }
    if (branch.fleetlimit !== undefined) {
        const ok = fleet.countsAs.length <= branch.fleetlimit;
        if (!ok) note('fleetSize');
        checks.push({ kind: 'fleetlimit', ids: [], limit: branch.fleetlimit, ok, hits: [] });
    }
    if (branch.fleetExact !== undefined) {
        const ok = fleet.countsAs.length === branch.fleetExact;
        if (!ok) note('fleetSize');
        checks.push({ kind: 'fleetExact', ids: [], exact: branch.fleetExact, ok, hits: [] });
    }
    if (branch.banshiptype?.length) {
        const ok = !branch.banshiptype.some(type => fleet.stype.includes(type));
        if (!ok) note('banned');
        checks.push({
            kind: 'banshiptype', ids: [...branch.banshiptype], ok,
            hits: hitsBy(i => branch.banshiptype!.includes(fleet.stype[i])),
        });
    }
    if (branch.fastOnly) {
        const ok = !!fleet.soku?.length && fleet.soku.every(soku => soku >= FAST_SOKU);
        if (!ok) note('slow');
        checks.push({ kind: 'fastOnly', ids: [], ok, hits: hitsBy(i => (fleet.soku?.[i] ?? 0) < FAST_SOKU) });
    }
    return { ok: reason === null, reason, checks };
}

/** 編成條件求值（戰鬥／演習判定與面板／情報總括條件核對的單一真相來源）。 */
export function evaluateFleetFilter(sub: GoalSubgoal, fleet: FleetFacts, masters?: readonly number[]): FleetEvalResult {
    const shared = evaluateBranch(sub, fleet, masters);
    if (!sub.fleetAny?.length) return shared;
    const rawBranches = sub.fleetAny.map(branch => evaluateBranch(branch, fleet, masters));
    const branchMatchedIdx = rawBranches.findIndex(item => item.ok);
    let closestBranch = branchMatchedIdx >= 0 ? branchMatchedIdx : 0;
    if (branchMatchedIdx < 0) {
        let bestScore = -1;
        rawBranches.forEach((item, index) => {
            const passed = item.checks.filter(c => c.ok).length;
            const score = passed / Math.max(1, item.checks.length);
            if (score > bestScore) { bestScore = score; closestBranch = index; }
        });
    }
    // 任一方案成立都必須同時滿足共同必備條件（shared.ok），避免共同條件缺艦時介面把單一分支標成通過。
    const branches = shared.ok
        ? rawBranches
        : rawBranches.map(item => ({ ...item, ok: false, reason: item.reason ?? shared.reason }));
    if (!shared.ok) {
        return { ok: false, reason: shared.reason, checks: shared.checks, branches, matchedBranch: null, closestBranch };
    }
    if (branchMatchedIdx >= 0) {
        return { ok: true, reason: null, checks: shared.checks, branches, matchedBranch: branchMatchedIdx, closestBranch };
    }
    // 各方案皆未成立：取最接近成立的失敗原因（REASON_ORDER 越後越接近通過）。
    let bestReason: FleetReason | null = null;
    for (const item of branches) {
        if (!item.reason) continue;
        if (bestReason === null || REASON_ORDER.indexOf(item.reason) > REASON_ORDER.indexOf(bestReason)) bestReason = item.reason;
    }
    return { ok: false, reason: bestReason ?? 'escort', checks: shared.checks, branches, matchedBranch: null, closestBranch };
}

/** 編成條件；全部符合回傳 null。 */
export function fleetReason(sub: GoalSubgoal, fleet: FleetFacts): FleetReason | null {
    return evaluateFleetFilter(sub, fleet).reason;
}

/** 戰鬥與演習事件要求的最低評價；battle／battle_boss／practice 不看評價。 */
export function eventMinRank(event: string): 'S' | 'A' | 'B' | null {
    if (event === 'battle_rank_s' || event === 'battle_boss_win_rank_s' || event === 'practice_win_s') return 'S';
    if (event === 'battle_boss_win_rank_a' || event === 'practice_win_a') return 'A';
    if (event === 'battle_win' || event === 'battle_boss_win' || event === 'practice_win') return 'B';
    return null;
}

export const isPracticeEvent = (event: string) => event.startsWith('practice');

export const isBattleEvent = (event: string) => event.startsWith('battle');
export const isBossEvent = (event: string) => event.startsWith('battle_boss');

const RANKS = ['E', 'D', 'C', 'B', 'A', 'S'];
export function rankAtLeast(rank: string | undefined, min: 'S' | 'A' | 'B'): boolean {
    const r = RANKS.indexOf(rank ?? '');
    return r >= 0 && r >= RANKS.indexOf(min);
}

export type BattleReason = FleetReason | 'fleetUnknown' | 'notBoss' | 'node' | 'rank' | 'full';
// 同一場戰鬥對多個子目標各自失敗時，回報「走得最遠」的原因（越後面越接近計入）。
const REASON_ORDER: BattleReason[] = ['fleetUnknown', 'deck', 'banned', 'fleetSize', 'flagship', 'escort', 'slow', 'notBoss', 'node', 'rank', 'full'];

const FLEET_KEYS: (keyof GoalSubgoal)[] = [...FLEET_BRANCH_KEYS, 'fleetAny'];
export const hasFleetFilter = (sub: GoalSubgoal) => FLEET_KEYS.some(key => sub[key] !== undefined);

function needsDeckFact(sub: GoalSubgoal): boolean {
    return sub.deck !== undefined || !!sub.fleetAny?.some(branch => branch.deck !== undefined);
}

function evalFleetForSub(sub: GoalSubgoal, fleet: FleetFacts | null): BattleReason | null {
    if (!hasFleetFilter(sub)) return null;
    if (!fleet) return 'fleetUnknown';
    if (needsDeckFact(sub) && (fleet.deck === undefined || fleet.deck === null)) return 'fleetUnknown';
    if (sub.fastOnly && !fleet.soku) return 'fleetUnknown';
    return fleetReason(sub, fleet);
}

/**
 * 演習結算：practice（不論勝敗）、practice_win（B 以上）、_a、_s。演習艦隊不可考時，
 * 帶編成條件的子目標判為 fleetUnknown，不當成符合。
 */
export function judgePracticeGoals(
    def: QuestGoalDef, counts: readonly number[], rank: string | undefined, fleet: FleetFacts | null,
): { counted: number[]; reason: BattleReason | null } | null {
    const counted: number[] = [];
    let best: BattleReason | null = null;
    let relevant = false;
    def.subgoals.forEach((sub, index) => {
        if (!isPracticeEvent(sub.event)) return;
        relevant = true;
        const min = eventMinRank(sub.event);
        const reason: BattleReason | null = evalFleetForSub(sub, fleet)
            ?? (min && !rankAtLeast(rank, min) ? 'rank'
                : (counts[index] ?? 0) >= sub.required ? 'full' : null);
        if (reason === null) counted.push(index);
        else if (best === null || REASON_ORDER.indexOf(reason) > REASON_ORDER.indexOf(best)) best = reason;
    });
    if (!relevant) return null;
    return { counted, reason: counted.length ? null : best };
}

/** 遠征成功：不限遠征或 missionId 含本次遠征的子目標。沒有適用的子目標時回傳 null。 */
export function judgeMissionGoals(
    def: QuestGoalDef, counts: readonly number[], missionId: number | undefined,
): { counted: number[]; reason: BattleReason | null } | null {
    const counted: number[] = [];
    let relevant = false;
    def.subgoals.forEach((sub, index) => {
        if (sub.event !== 'mission_success') return;
        if (sub.missionId && (missionId === undefined || !sub.missionId.includes(missionId))) return;
        relevant = true;
        if ((counts[index] ?? 0) < sub.required) counted.push(index);
    });
    if (!relevant) return null;
    return { counted, reason: counted.length ? null : 'full' };
}

export interface BattleGoalFacts {
    maparea: number;
    mapcell: number;
    boss: boolean;
    rank: string | undefined;
    /** 出擊艦隊不可考（map/start 未保留、戰鬥封包的艦隊與出擊時不同）時為 null：帶編成條件的子目標判為 fleetUnknown。 */
    fleet: FleetFacts | null;
}

/**
 * 一場戰鬥對一個任務的判定：回傳本場計入的子目標索引，以及都未計入時的原因。
 * 沒有任何戰鬥類子目標適用此海域時回傳 null（不記錄）。
 */
export function judgeBattleGoals(
    def: QuestGoalDef, counts: readonly number[], facts: BattleGoalFacts,
): { counted: number[]; reason: BattleReason | null } | null {
    const counted: number[] = [];
    let best: BattleReason | null = null;
    let relevant = false;
    def.subgoals.forEach((sub, index) => {
        if (!isBattleEvent(sub.event)) return;
        if (sub.maparea && !sub.maparea.includes(facts.maparea)) return;
        relevant = true;
        const reason: BattleReason | null = evalFleetForSub(sub, facts.fleet)
            ?? (isBossEvent(sub.event) && !facts.boss ? 'notBoss'
                : sub.mapcell && !sub.mapcell.includes(facts.mapcell) ? 'node'
                    : eventMinRank(sub.event) && !rankAtLeast(facts.rank, eventMinRank(sub.event)!) ? 'rank'
                        : (counts[index] ?? 0) >= sub.required ? 'full' : null);
        if (reason === null) counted.push(index);
        else if (best === null || REASON_ORDER.indexOf(reason) > REASON_ORDER.indexOf(best)) best = reason;
    });
    if (!relevant) return null;
    return { counted, reason: counted.length ? null : best };
}

/** 抵達節點（map/next）：只看 reach_mapcell 子目標，節點相符才回傳。 */
export function judgeReachGoals(
    def: QuestGoalDef, counts: readonly number[], maparea: number, mapcell: number, fleet: FleetFacts | null,
): { counted: number[]; reason: BattleReason | null } | null {
    const counted: number[] = [];
    let best: BattleReason | null = null;
    let relevant = false;
    def.subgoals.forEach((sub, index) => {
        if (sub.event !== 'reach_mapcell') return;
        if (sub.maparea && !sub.maparea.includes(maparea)) return;
        if (sub.mapcell && !sub.mapcell.includes(mapcell)) return;
        relevant = true;
        const reason: BattleReason | null = evalFleetForSub(sub, fleet)
            ?? ((counts[index] ?? 0) >= sub.required ? 'full' : null);
        if (reason === null) counted.push(index);
        else if (best === null || REASON_ORDER.indexOf(reason) > REASON_ORDER.indexOf(best)) best = reason;
    });
    if (!relevant) return null;
    return { counted, reason: counted.length ? null : best };
}

/** 本場擊沉的敵艦種 → 各 sinking 子目標可加的數量。 */
export function sinkingGains(def: QuestGoalDef, sunkTypes: readonly number[]): Map<number, number> {
    const gains = new Map<number, number>();
    def.subgoals.forEach((sub, index) => {
        if (sub.event !== 'sinking') return;
        const n = sunkTypes.filter(type => SINKING_SHIP_TYPES.includes(type) && (!sub.shipType || sub.shipType.includes(type))).length;
        if (n > 0) gains.set(index, n);
    });
    return gains;
}

/** 一次工廠類動作的事實。 */
export interface FactoryFacts {
    event: string;
    /** create_item 的取得件數（三連開發算 3）、destroy_ship 的艘數；其餘事件為 1。 */
    amount: number;
    /** destory_item：每件廢棄裝備的 master id 與類別；倉庫或 master 查不到時為 -1（不符合任何篩選，只會少算）。 */
    gears?: readonly { id: number; type: number }[];
    /** remodel_ship：查得到艦種的素材艦艦種。 */
    materialTypes?: readonly number[];
}

/** 一次工廠類動作 → 各子目標可加的數量。 */
export function factoryGains(def: QuestGoalDef, facts: FactoryFacts): Map<number, number> {
    const gains = new Map<number, number>();
    def.subgoals.forEach((sub, index) => {
        if (sub.event !== facts.event) return;
        let n = facts.amount;
        if (sub.event === 'destory_item') {
            const gears = facts.gears ?? [];
            n = sub.times ? 1
                : sub.anyItem ? gears.length
                : sub.slotitemType2 ? gears.filter(gear => sub.slotitemType2!.includes(gear.type)).length
                    : gears.filter(gear => sub.slotitemId?.includes(gear.id)).length;
        }
        if (sub.materialShipType) {
            const hits = (facts.materialTypes ?? []).filter(type => sub.materialShipType!.includes(type)).length;
            if (hits < (sub.materialShipMinCount ?? 3)) return;
        }
        if (n > 0) gains.set(index, n);
    });
    return gains;
}

export function goalTotal(def: QuestGoalDef): number {
    return def.subgoals.reduce((sum, sub) => sum + sub.required, 0);
}

export function goalCount(def: QuestGoalDef, counts: readonly number[]): number {
    return def.subgoals.reduce((sum, sub, index) => sum + Math.min(sub.required, counts[index] ?? 0), 0);
}

/** 遊戲每日 05:00 JST（20:00 UTC）換日；回傳遊戲日序號。 */
export function questDay(ts: number): number {
    return Math.floor((ts - 20 * 3600_000) / DAY_MS);
}

/** 海域清單的顯示：同一海域連號縮成「2-1〜2-5」。 */
export function mapListLabel(mapareas: readonly number[]): string {
    const sorted = [...new Set(mapareas)].sort((a, b) => a - b);
    const parts: string[] = [];
    let start = 0;
    for (let i = 1; i <= sorted.length; i++) {
        const prev = sorted[i - 1], cur = sorted[i];
        if (cur === prev + 1 && Math.floor(cur / 10) === Math.floor(prev / 10)) continue;
        const a = sorted[start], b = prev;
        const code = (n: number) => `${Math.floor(n / 10)}-${n % 10}`;
        parts.push(a === b ? code(a) : b - a === 1 ? `${code(a)}/${code(b)}` : `${code(a)}〜${code(b)}`);
        start = i;
    }
    return parts.join('/');
}

// 條件表收錄、但事件尚未支援的任務：只有「單一子目標、不帶任何篩選」時才沿用舊的動作計數，
// 其餘（演習評價、指定遠征、編成限定……）不推算次數，只顯示伺服器回報。
const SIMPLE_EVENT_KINDS: Record<string, QuestGoal['kind']> = {
    practice: 'practiceAttempt', practice_win: 'practiceWin', mission_success: 'expedition',
    supply: 'supply', repair: 'dock', create_item: 'development', create_ship: 'build',
    remodel_item: 'remodel', remodel_ship: 'modernization', destroy_ship: 'shipScrap',
};

export function simpleGoalFromDef(def: QuestGoalDef): QuestGoal | null {
    if (def.subgoals.length !== 1) return null;
    const [sub] = def.subgoals;
    const filtered = Object.keys(sub).some(key => !['key', 'event', 'required', 'init'].includes(key));
    const kind = SIMPLE_EVENT_KINDS[sub.event];
    return !filtered && kind && !def.resetInterval ? { kind, target: sub.required } : null;
}
