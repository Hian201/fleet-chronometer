// 工廠「改修試算」子頁：選一件目標裝備，依鎮守府現有裝備與資材列出步驟與缺口。
//
// 計算全在 utils/akashi-cost.ts（純函式）；本檔只整理 GameState 成它的輸入、產生 HTML 與處理事件。
// 起點／目標選擇器在 akashi-calc-picker.ts。只讀本機狀態，不寫 DB。
//
// 重繪（design-guidelines §4.2）：起點、目標、目標星級、策略等控制項只在進入子頁時建一次；
// 封包更新只重畫步驟、缺口表與計數，就地更新按鈕摘要與星級選單。選擇器開著時不動對話框，關閉時才套用。
// 選擇記在以 GameState 為鍵的記憶體內（不落地）：切換語言整區重繪後仍保留目前的試算。
import type { OverviewSection, SectionContext } from './types';
import type { GameState } from '@/utils/state';
import { getLang, t } from '@/utils/ui-i18n';
import { AKASHI_COST_BLOCKS, type AkashiCostRef, type AkashiCostHelper } from '@/utils/akashi-cost-data';
import {
    applySelfMade, computeCost, makeOptions, pickDefaultBody, resolveSegments,
    type AkashiStrategy, type BodyPick, type CostBody, type CostResult, type CostRoute, type CostStep,
    type GearInstance, type MadeRow, type MakeRecipe, type ResolveResult, type ResolvedSegment, type SegmentCost, type SegmentGroup, type SelfMadeResult,
} from '@/utils/akashi-cost';
import { groupHelpers, ownedShipMasterIds } from '@/utils/akashi-owned';
import { itemCatalog, useItemDisplayName } from '@/utils/item-catalog';
import { esc, fmtNum, gearIconHtml, hashParams, loadJsonPrefs, matIconHtml, saveJsonPrefs, USE_ITEM_ICONS } from '../lib';
import { loadImprovePins } from '@/utils/improve-pins';
import { calcCapOf, openCalcPicker, routeKey, starLabel, type PickerMode, type PickerResult, rankedRoutesFor, calcRoutesTo } from './akashi-calc-picker';
import { setHtml } from '@/utils/safe-html';

const BLOCKS = AKASHI_COST_BLOCKS;

/** 工廠把日程捷徑的裝備交給本子頁的事件（detail: { gear }）。 */
export const AKASHI_CALC_GEAR_EVENT = 'kc-calc-gear';
export const CALC_PREFS_KEY = 'kc-factory-calc';

// ---------------------------------------------------------------------------
// 偏好
// ---------------------------------------------------------------------------

const STRATEGIES: readonly AkashiStrategy[] = ['normal', 'sure6', 'upgradeOnly', 'sure'];
const STRATEGY_KEYS: Record<AkashiStrategy, string> = {
    normal: 'ov.acStratNormal', sure6: 'ov.acStratSure6', upgradeOnly: 'ov.acStratUpgrade', sure: 'ov.acStratSure',
};
export interface CalcPrefs { strategy: AkashiStrategy; showSteps: boolean }
export const DEFAULT_CALC_PREFS: CalcPrefs = { strategy: 'sure6', showSteps: true };

/** 「顯示步驟」與確實化策略合存一個 JSON；欄位不合法時各自回預設。 */
export function parseCalcPrefs(raw: unknown): CalcPrefs {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    return {
        strategy: STRATEGIES.includes(o.strategy as AkashiStrategy) ? o.strategy as AkashiStrategy : DEFAULT_CALC_PREFS.strategy,
        showSteps: typeof o.showSteps === 'boolean' ? o.showSteps : DEFAULT_CALC_PREFS.showSteps,
    };
}
export const loadCalcPrefs = (): CalcPrefs => loadJsonPrefs(CALC_PREFS_KEY, { ...DEFAULT_CALC_PREFS }, parseCalcPrefs);

// ---------------------------------------------------------------------------
// 從 GameState 整理純函式的輸入
// ---------------------------------------------------------------------------

export interface CalcInstances {
    list: GearInstance[];
    /** 實例 id → 裝備它的艦名或「基地航空隊」。 */
    holder: Map<number, string>;
}

/** 持有實例。使用中＝艦娘一般槽、補強增設與基地航空隊（同 state.prepFacts() 的範圍）；locked 未知時為 null，不猜。 */
export function calcInstances(state: GameState): CalcInstances {
    const holder = new Map<number, string>();
    for (const ship of state.ships.values()) {
        for (const id of [...(ship?.api_slot ?? []), ship?.api_slot_ex]) {
            if (Number(id) > 0) holder.set(Number(id), state.shipName(Number(ship.api_ship_id)));
        }
    }
    for (const base of state.airBases.values()) {
        for (const plane of base?.api_plane_info ?? []) {
            if (Number(plane?.api_slotid) > 0) holder.set(Number(plane.api_slotid), t('ov.acAirBase'));
        }
    }
    const list = [...state.slotItems].map(([id, item]): GearInstance =>
        ({ id, mst: item.mst, level: item.level, locked: item.locked ?? null, inUse: holder.has(id) }));
    return { list, holder };
}

type BodySel = { kind: 'held'; id: number } | { kind: 'assumed'; level: number };
export interface CalcSel {
    route: CostRoute | null;
    /** 玩家要的最終星級（低於本體星級時保留，作達標說明）。 */
    endStar: number;
    body: BodySel;
    bodySource: 'auto' | 'manual';
    bodyReason: BodyPick['reason'] | null;
    /** 因裝備庫未載入而自動暫用假設 ★0，首次載入時補選一次。 */
    awaiting: boolean;
    /** 段 key → 玩家選的子區塊索引（見 resolveSegments 的 picks）。 */
    picks: Map<string, number>;
    /** 缺件的裝備型號 → 選用自製配方的本體型號；沒有紀錄＝直接補齊（見 applySelfMade）。 */
    make: Map<number, number>;
}
export const emptyCalcSel = (): CalcSel => ({
    route: null, endStar: 0, body: { kind: 'assumed', level: 0 }, bodySource: 'auto', bodyReason: null, awaiting: false, picks: new Map(), make: new Map(),
});

const purposeOf = (route: CostRoute): 'improve' | 'upgrade' => (route.hops.length ? 'upgrade' : 'improve');
const hasStages = (gear: number) => BLOCKS.some(block => block.gear === gear && block.stages.length > 0);

/** 依目前路線的目的重挑自動本體。 */
export function autoPickBody(state: GameState, sel: CalcSel, instances: readonly GearInstance[]): void {
    if (!sel.route) return;
    const capOf = calcCapOf(state);
    const pick = pickDefaultBody(sel.route.start, capOf(sel.route.start), purposeOf(sel.route), instances, state.slotItemInventoryKnown);
    sel.body = pick.kind === 'held' ? { kind: 'held', id: pick.instance.id } : { kind: 'assumed', level: 0 };
    sel.bodySource = 'auto';
    sel.bodyReason = pick.reason;
    sel.awaiting = pick.kind === 'assumed' && pick.reason === 'inventoryUnknown';
}

/** 預設終點：直接升星到上限；更新取得只計到最後一跳的產出星級。 */
export function defaultEndStar(state: GameState, route: CostRoute): number {
    return route.hops.length ? route.hops[route.hops.length - 1].star ?? 0 : calcCapOf(state)(route.start);
}

/** 日程捷徑：以該裝備為起點與目標，直接升星到上限。沒有配方時回 false，保留原試算。 */
export function applyShortcut(state: GameState, sel: CalcSel, gear: number, instances: readonly GearInstance[]): boolean {
    if (!hasStages(gear)) return false;
    sel.route = { start: gear, hops: [] };
    sel.endStar = calcCapOf(state)(gear);
    sel.picks.clear();
    sel.make.clear();
    autoPickBody(state, sel, instances);
    return true;
}

/** 換路線：相同路線不動；同起點且本體是手動指定時保留本體，其餘依新目的重挑。 */
export function applyRoute(state: GameState, sel: CalcSel, route: CostRoute, instances: readonly GearInstance[]): boolean {
    if (sel.route && routeKey(sel.route) === routeKey(route)) return false;
    const sameStart = sel.route?.start === route.start;
    sel.route = route;
    sel.make.clear();
    sel.endStar = defaultEndStar(state, route);
    if (!(sameStart && sel.bodySource === 'manual')) autoPickBody(state, sel, instances);
    return true;
}

/**
 * 起點選擇器選了 gear 之後的走法：
 * same＝同起點（只開本體清單）；toTarget＝可通往目前目標，改走排序最前的路線並保留目標，
 * end 為套用後的目標星級，adjust 表示原目標星級低於新起點（或其更新產出）而須調高，要先確認；
 * other＝改算其他裝備（重設目標，同日程捷徑改至該型上限）。
 */
export type StartSwitch =
    | { kind: 'same' }
    | { kind: 'toTarget'; route: CostRoute; end: number; adjust: boolean }
    | { kind: 'other' };

export function planStartSwitch(state: GameState, sel: CalcSel, gear: number, instances: readonly GearInstance[]): StartSwitch {
    const route = sel.route;
    if (route && route.start === gear) return { kind: 'same' };
    const target = route ? route.hops[route.hops.length - 1]?.to ?? route.start : null;
    const first = target === null ? undefined : rankedRoutesFor(state, target, instances).find(rr => rr.route.start === gear);
    if (!first || target === null) return { kind: 'other' };
    // 新下限：更新取得為最後一跳的產出星級，直接升星為預設本體的星級（同 applyRoute 換起點時的自動本體）
    const last = first.route.hops[first.route.hops.length - 1];
    const lo = last ? last.star ?? 0 : first.body.kind === 'held' ? first.body.instance.level : 0;
    const prev = sel.endStar;
    // 原目標星級超出新目標上限時改用新路線的預設終點
    if (prev > calcCapOf(state)(target)) return { kind: 'toTarget', route: first.route, end: defaultEndStar(state, first.route), adjust: false };
    return { kind: 'toTarget', route: first.route, end: Math.max(prev, lo), adjust: lo > prev };
}

/** 套用 planStartSwitch 的結果。改算其他裝備而沒有配方時回 false，保留原試算。 */
export function applyStartSwitch(state: GameState, sel: CalcSel, gear: number, plan: StartSwitch, instances: readonly GearInstance[]): boolean {
    if (plan.kind === 'same') return true;
    if (plan.kind === 'other') return applyShortcut(state, sel, gear, instances);
    applyRoute(state, sel, plan.route, instances);
    sel.endStar = plan.end;
    return true;
}

/** 庫存首次載入：自動暫用的假設 ★0 依同一規則補選一次；不動目標、終點與策略。 */
export function onInventoryLoaded(state: GameState, sel: CalcSel, instances: readonly GearInstance[]): boolean {
    if (!sel.awaiting || !state.slotItemInventoryKnown) return false;
    sel.awaiting = false;
    if (sel.bodySource !== 'auto') return false;
    autoPickBody(state, sel, instances);
    return true;
}

/** 讀一次網址的 gear 參數並從網址移除（避免切語言重繪時又套用一次）。 */
export function takeGearParam(): number | null {
    const params = hashParams();
    const raw = params.get('gear');
    if (raw === null) return null;
    params.delete('gear');
    const index = location.hash.indexOf('?');
    const base = index < 0 ? location.hash : location.hash.slice(0, index);
    const rest = params.toString();
    history.replaceState(null, '', `${location.pathname}${location.search}${base}${rest ? `?${rest}` : ''}`);
    const gear = Number(raw);
    return Number.isSafeInteger(gear) && gear > 0 ? gear : null;
}

// ---------------------------------------------------------------------------
// 試算
// ---------------------------------------------------------------------------

export type CalcView =
    | { kind: 'empty' }
    | { kind: 'gone' }
    | { kind: 'moved' }
    | {
        kind: 'ok';
        route: CostRoute;
        body: CostBody;
        bodyLevel: number;
        end: number;
        resolved: ResolveResult;
        cost: CostResult;
        /** 主線＋自製合併後的列；資材與道具各自依自己的載入狀態判定。 */
        rows: MadeRow[];
        shortCount: number;
        /** 套用自製選擇後的結果；主線待選二番艦（pending）時為 null。 */
        made: SelfMadeResult | null;
        /** 主線直接缺少且有配方的裝備 → 配方清單（本體型號遞增）。 */
        makeOptions: Map<number, MakeRecipe[]>;
        ownedShips: ReadonlySet<number> | null;
    };

/**
 * 從最新狀態試算。持有本體換型時，若新型仍在路線上就從現況接著算（會改寫 sel.route）；
 * 已不在路線上或實例消失時回 moved／gone，請玩家重選。
 */
export function evaluateCalc(state: GameState, sel: CalcSel, strategy: AkashiStrategy, instances: readonly GearInstance[]): CalcView {
    if (!sel.route) return { kind: 'empty' };
    let route = sel.route;
    let body: CostBody;
    if (sel.body.kind === 'held') {
        const id = sel.body.id;
        const inst = instances.find(item => item.id === id);
        if (!inst) return { kind: 'gone' };
        if (inst.mst !== route.start) {
            const gears = [route.start, ...route.hops.map(hop => hop.to)];
            const k = gears.indexOf(inst.mst);
            if (k < 0 || gears.lastIndexOf(inst.mst) !== k) return { kind: 'moved' };
            route = { start: inst.mst, hops: route.hops.slice(k) };
            sel.route = route;
        }
        body = { kind: 'held', instance: inst };
    } else body = { kind: 'assumed', level: sel.body.level };
    const bodyLevel = body.kind === 'held' ? body.instance.level : body.level;
    const last = route.hops[route.hops.length - 1];
    const end = Math.max(sel.endStar, last ? last.star ?? 0 : bodyLevel);
    const ownedShips = state.ships.size > 0 ? ownedShipMasterIds(state) : null;
    const resolved = resolveSegments({
        route, blocks: BLOCKS, bodyLevel, endStar: end, strategy, capOf: calcCapOf(state), ownedShips, picks: sel.picks,
    });
    const materials = new Map<number, number>();
    for (let apiId = 1; apiId <= 8; apiId++) {
        const n = state.materialCount(apiId);
        if (n !== null) materials.set(apiId, n);
    }
    const input = {
        route, blocks: BLOCKS, resolved, body, strategy,
        inventory: { known: state.slotItemInventoryKnown, materials, useitems: state.useItemCounts ?? new Map(), slotItems: instances },
    };
    const cost = computeCost(input);
    let rows: MadeRow[] = [];
    let shortCount = 0;
    let made: SelfMadeResult | null = null;
    let options = new Map<number, MakeRecipe[]>();
    if (cost.status === 'ok') {
        const opts = { capOf: calcCapOf(state), ownedShips };
        options = makeOptions(input, cost, opts);
        made = applySelfMade(input, cost, sel.make, opts);
        // 資材與道具不跟著裝備庫的載入狀態：各自有值就判定（need 為主線＋自製），沒值才不可考
        rows = made.rows.map((row): MadeRow => {
            if (row.kind === 's') return row;
            const avail = row.kind === 'm' ? state.materialCount(row.id) : state.useItemCount(row.id);
            const gap = avail === null ? null : Math.max(0, row.need - avail);
            return { ...row, avail, gap, status: gap === null ? 'unknown' : gap > 0 ? 'short' : 'enough' };
        });
        shortCount = rows.filter(row => row.status === 'short').length + (cost.startBody?.status === 'short' ? 1 : 0);
    }
    return { kind: 'ok', route, body, bodyLevel, end, resolved, cost, rows, shortCount, made, makeOptions: options, ownedShips };
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const MAT_FILES: Record<number, [string, string]> = { 5: ['torch', 'mat.torch.full'], 7: ['devmat', 'mat.devmat.full'], 8: ['screw', 'mat.screw.full'] };
const RES_KEYS = [['fuel', 'mat.fuel.full'], ['ammo', 'mat.ammo.full'], ['steel', 'mat.steel.full'], ['bauxite', 'mat.bauxite.full']] as const;

function refLabel(state: GameState, kind: 's' | 'u' | 'm', id: number): { icon: string; name: string } {
    if (kind === 's') return { icon: gearIconHtml(state.gearIconId(id)), name: state.gearName(id) };
    if (kind === 'm') {
        const file = MAT_FILES[id];
        const entry = itemCatalog.find(item => item.countSource.kind === 'material' && item.countSource.apiId === id);
        const name = file ? t(file[1]) : entry?.names[getLang()] ?? `#${id}`;
        return { icon: file ? matIconHtml(file[0], '') : '', name };
    }
    const entry = itemCatalog.find(item => item.countSource.kind === 'useitem' && item.countSource.id === id);
    const icon = entry && USE_ITEM_ICONS[entry.id] ? `<img class="m-icon" src="/icons/${USE_ITEM_ICONS[entry.id]}.svg" alt="">` : '';
    return { icon, name: useItemDisplayName(id, getLang(), state.useItemName(id)) };
}

const refHtml = (state: GameState, ref: AkashiCostRef, times = 1) => {
    const { icon, name } = refLabel(state, ref[0], ref[1]);
    return `<span class="ac-ref">${icon}<span>${esc(name)}</span><b>×${fmtNum(ref[2] * times)}</b></span>`;
};

const daysText = (days: string) => (days.length >= 7 ? t('ov.acEveryDay') : [...days].map(day => t(`ov.ipDay${day}`)).join(t('ov.acDaySep')));

/** 一組候選的改修秘書艦：同艦各形態併成一個名字，持有者標 ✓；明石單獨另列。 */
function helpersText(state: GameState, helpers: readonly AkashiCostHelper[], owned: ReadonlySet<number> | null): string {
    return helpers.map(helper => {
        const names = helper.ships.length === 0 ? t('ov.acSolo')
            : groupHelpers(helper.ships.map(id => ({ masterId: id, owned: owned?.has(id) ?? false })))
                .map(group => `${group.owned ? '✓' : ''}${state.shipName(group.shown)}`).join(t('ui.listSep'));
        return `${names}${t('ov.acDays', { days: daysText(helper.days) })}`;
    }).join(t('ui.listSep'));
}
const groupHelpersText = (state: GameState, group: SegmentGroup, owned: ReadonlySet<number> | null) =>
    helpersText(state, group.candidates.flatMap(c => c.helpers), owned);

function segLabel(state: GameState, seg: Pick<ResolvedSegment, 'kind' | 'from' | 'to' | 'gear'>, route?: CostRoute, hopIndex = 0): string {
    if (seg.kind === 'upgrade') return t('ov.acSegUpgrade', { name: state.gearName(route?.hops[hopIndex]?.to) });
    return t('ov.acSegImprove', { a: starLabel(seg.from), b: starLabel(seg.to), n: seg.to - seg.from });
}

const basisText = (seg: ResolvedSegment): string => {
    const parts: string[] = [];
    if (seg.status === 'auto') parts.push(t(seg.reason === 'onlyHeldHelper' ? 'ov.acBasisOnlyHeld' : 'ov.acBasisCheaper'));
    if (seg.status === 'picked') parts.push(t('ov.acBasisPicked'));
    if (seg.missingHelpers) parts.push(t('ov.acMissingHelpers'));
    if (seg.helpersUnknown) parts.push(t('ov.acHelpersUnknown'));
    return parts.join(t('ui.listSep'));
};

const costLine = (state: GameState, cost: Pick<SegmentCost, 'dev' | 'screw' | 'items'>, times = 1) => [
    ...[[7, cost.dev], [8, cost.screw]].map(([id, n]) => {
        const { icon, name } = refLabel(state, 'm', id as number);
        return `<span class="ac-ref">${icon}<span>${esc(name)}</span><b>${n === null ? `<span class="gl-unknown">${esc(t('ov.glUnknown'))}</span>` : `×${fmtNum((n as number) * times)}`}</b></span>`;
    }),
    ...cost.items.map(ref => refHtml(state, ref, times)),
].join('');

const hopHead = (state: GameState, route: CostRoute, hopIndex: number): string => {
    const gear = hopIndex === 0 ? route.start : route.hops[hopIndex - 1].to;
    return `<li class="ac-hop">${gearIconHtml(state.gearIconId(gear))}<span>${esc(state.gearName(gear))}</span></li>`;
};

/** 一條路線的步驟列（含各跳標題）；主線與自製單件明細共用同一套版面。 */
function stepItemsHtml(state: GameState, route: CostRoute, resolved: ResolveResult, steps: readonly CostStep[], ownedShips: ReadonlySet<number> | null): string[] {
    const segOf = (step: Pick<CostStep, 'kind' | 'hopIndex' | 'from' | 'to'>) => resolved.segments.find(seg =>
        seg.hopIndex === step.hopIndex && seg.kind === step.kind && (seg.kind === 'upgrade' || (seg.from <= step.from && step.to <= seg.to)));
    const items: string[] = [];
    let lastHop = -1;
    for (const step of steps) {
        if (step.hopIndex !== lastHop) { items.push(hopHead(state, route, step.hopIndex)); lastHop = step.hopIndex; }
        const seg = segOf(step);
        const head = step.kind === 'upgrade'
            ? `${t('ov.acStepUpgrade')} → ${state.gearName(route.hops[step.hopIndex].to)}${step.status === 'unknownRecipe' && seg?.status === 'unknownRecipe' ? '' : ` ★+${step.to}`}`
            : `${starLabel(step.from)} → ${starLabel(step.to)}`;
        const tags = [
            step.kind === 'improve' ? `<span class="ac-times">${esc(t('ov.acTimes', { n: step.count }))}</span>` : '',
            step.unit?.sure ? `<span class="ac-tag">${esc(t('factory.certain'))}</span>` : '',
            step.status === 'unknownRecipe' ? `<span class="ac-tag gl-unknown">${esc(t('ov.acUnknownRecipe'))}</span>` : '',
        ].join('');
        const body = step.unit ? `<div class="ac-step-cost">${costLine(state, step.unit, step.count)}</div>` : '';
        const chosen = seg?.chosen !== undefined ? seg.groups[seg.chosen] : undefined;
        const basis = seg ? basisText(seg) : '';
        const meta = chosen ? `<div class="ac-step-meta">${esc(groupHelpersText(state, chosen, ownedShips))}${basis ? `<span class="ac-basis">（${esc(basis)}）</span>` : ''}</div>` : '';
        items.push(`<li class="ac-step"><div class="ac-step-head"><span>${esc(head)}</span>${tags}</div>${body}${meta}</li>`);
    }
    return items;
}

/** 自製追加摘要：成品、件數與本體、合計資材；單件明細收在原生 details，收合不影響計算。 */
function makePlansHtml(state: GameState, made: SelfMadeResult, ownedShips: ReadonlySet<number> | null, makeOpen: ReadonlySet<number>): string {
    if (!made.plans.length) return '';
    return `<div class="ac-make-plans">${made.plans.map(plan => {
        const head = t('ov.acMakeHead', { name: state.gearName(plan.gear), n: fmtNum(plan.count), from: state.gearName(plan.recipe.start) });
        return `<div class="ac-make-plan"><div class="ac-make-head">${gearIconHtml(state.gearIconId(plan.gear))}<span>${esc(head)}</span></div>
            <div class="ac-step-cost">${costLine(state, plan.total)}</div>
            <details class="ac-make-detail" data-gear="${plan.gear}"${makeOpen.has(plan.gear) ? ' open' : ''}><summary><span class="ac-res-caret" aria-hidden="true"></span>${esc(t('ov.acMakeDetail'))}</summary><ol class="ac-step-list">${stepItemsHtml(state, plan.recipe.route, plan.recipe.resolved, plan.recipe.steps, ownedShips).join('')}</ol></details></div>`;
    }).join('')}</div>`;
}

/** 左欄步驟：每段只標狀態，不放選項（關閉「顯示步驟」也能在右欄完成）。主線步驟之後接自製摘要。 */
export function calcStepsHtml(state: GameState, view: CalcView, makeOpen: ReadonlySet<number> = new Set()): string {
    if (view.kind !== 'ok') return '';
    const { route, resolved, cost } = view;
    if (cost.status === 'pending') {
        const items: string[] = [];
        let lastHop = -1;
        for (const seg of resolved.segments) {
            if (seg.hopIndex !== lastHop) { items.push(hopHead(state, route, seg.hopIndex)); lastHop = seg.hopIndex; }
            const tag = seg.status === 'pending' ? `<span class="ac-tag ac-tag-ask">${esc(t('ov.acSegPending'))}</span>`
                : seg.status === 'unknownRecipe' ? `<span class="ac-tag gl-unknown">${esc(t('ov.acUnknownRecipe'))}</span>`
                    : `<span class="ac-tag">${esc(t('ov.acSegDecided'))}</span>`;
            items.push(`<li class="ac-step"><div class="ac-step-head"><span>${esc(segLabel(state, seg, route, seg.hopIndex))}</span>${tag}</div></li>`);
        }
        return `<ol class="ac-step-list">${items.join('')}</ol>`;
    }
    if (!cost.steps.length) return `<div class="ov-empty">${esc(t('ov.acNoSteps'))}</div>`;
    return `<ol class="ac-step-list">${stepItemsHtml(state, route, resolved, cost.steps, view.ownedShips).join('')}</ol>${view.made ? makePlansHtml(state, view.made, view.ownedShips, makeOpen) : ''}`;
}

/** 待製作的列不顯示 ✓：成品還沒入庫。 */
const gapCell = (status: MadeRow['status'], gap: number | null, make = 0) =>
    (status === 'short' ? `<span class="gl-short">${fmtNum(gap ?? 0)}</span>`
        : status === 'unknown' ? `<span class="gl-unknown">${esc(t('ov.glUnknown'))}</span>`
            : status === 'make' ? ''
                : `<span class="gl-enough" aria-label="${esc(t('ov.glEnough'))}">✓</span>`)
    + (make > 0 ? `<span class="ac-tag ac-make-tag">${esc(t('ov.acMakeTag', { n: fmtNum(make) }))}</span>` : '');

/** 缺件列名稱下方的取得方式：直接補齊（預設）與各條配方。 */
function makeButtonsHtml(state: GameState, gear: number, recipes: readonly MakeRecipe[], view: Extract<CalcView, { kind: 'ok' }>): string {
    const picked = view.made?.plans.find(plan => plan.gear === gear)?.recipe.start ?? null;
    const btn = (start: number, label: string) =>
        `<button type="button" class="rs-mini ac-make-opt" data-gear="${gear}" data-start="${start}" aria-pressed="${picked === (start || null)}">${esc(label)}</button>`;
    return `<div class="ac-make" role="group" aria-label="${esc(t('ov.acMakeGroup', { name: state.gearName(gear) }))}">${btn(0, t('ov.acMakeDirect'))}${recipes.map(recipe =>
        btn(recipe.start, recipes.length > 1 ? t('ov.acMakeFrom', { name: state.gearName(recipe.start) }) : t('ov.acMakeOne'))).join('')}</div>`;
}

/** 右欄要提問的段：玩家按「變更」重開的段優先，其次第一個無法自動決定的段。 */
export function questionSegment(view: CalcView, reopen: ReadonlySet<string>): ResolvedSegment | null {
    if (view.kind !== 'ok') return null;
    return view.resolved.segments.find(seg => reopen.has(seg.key) && seg.groups.length > 1)
        ?? view.resolved.segments.find(seg => seg.status === 'pending') ?? null;
}

function questionHtml(state: GameState, view: Extract<CalcView, { kind: 'ok' }>, seg: ResolvedSegment, reopened: boolean): string {
    const owned = view.ownedShips;
    const opts = seg.groups.map((group, index) => {
        const ownText = group.owned === null ? t('ov.glUnknown') : group.owned ? t('ov.acOwned') : t('ov.acNotOwned');
        const on = seg.chosen === index;
        return `<li><button type="button" class="ac-q-opt${on ? ' on' : ''}" data-seg="${esc(seg.key)}" data-block="${group.candidates[0].block}" aria-pressed="${on}">
            <span class="ac-q-who">${esc(groupHelpersText(state, group, owned))}</span>
            <span class="ac-q-own dim">${esc(ownText)}</span>
            <span class="ac-step-cost">${costLine(state, group.cost)}</span></button></li>`;
    }).join('');
    const notes = [seg.missingHelpers ? t('ov.acMissingHelpers') : '', seg.helpersUnknown ? t('ov.acHelpersUnknown') : ''].filter(Boolean);
    return `<div class="ac-q" role="group" aria-labelledby="ac-q-title">
        <p class="ac-q-title" id="ac-q-title">${esc(t('ov.acQuestion', { seg: segLabel(state, seg, view.route, seg.hopIndex) }))}</p>
        ${notes.length ? `<p class="ac-note dim">${esc(notes.join(t('ui.listSep')))}</p>` : ''}
        <ul class="ac-q-list">${opts}</ul>
        <p class="ac-note dim">${esc(t('ov.acQuestionNote'))}</p>
        ${reopened ? `<button type="button" class="rs-mini ac-q-cancel" data-seg="${esc(seg.key)}">${esc(t('ov.acCancel'))}</button>` : ''}
    </div>`;
}

export interface SideOptions { shortOnly: boolean; resOpen: boolean; reopen: ReadonlySet<string> }

/** 右欄：提問、或「需求／可用／缺口」表（含起始本體列）＋基本資源折疊。 */
export function calcSideHtml(state: GameState, view: CalcView, opts: SideOptions): string {
    if (view.kind === 'empty') return `<div class="ov-empty">${esc(t('ov.acEmpty'))}</div>`;
    if (view.kind === 'gone' || view.kind === 'moved') {
        return `<div class="ov-empty"><p>${esc(t(view.kind === 'gone' ? 'ov.acBodyGone' : 'ov.acBodyMoved'))}</p><p><button type="button" class="rs-mini ac-body-btn">${esc(t('ov.acChangeBody'))}</button></p></div>`;
    }
    const q = questionSegment(view, opts.reopen);
    if (q) return questionHtml(state, view, q, opts.reopen.has(q.key));
    const cost = view.cost;
    if (cost.status !== 'ok') return '';
    // 二番艦入口：有多組可選的段落，列出採用的組與依據，可重新展開
    const helperLines = view.resolved.segments.filter(seg => seg.groups.length > 1 && seg.chosen !== undefined).map(seg => {
        const basis = basisText(seg);
        return `<p class="ac-helper-line"><span>${esc(t('ov.acHelperLine', { seg: segLabel(state, seg, view.route, seg.hopIndex), names: groupHelpersText(state, seg.groups[seg.chosen!], view.ownedShips) }))}${basis ? `<span class="dim">（${esc(basis)}）</span>` : ''}</span><button type="button" class="rs-mini ac-reopen" data-seg="${esc(seg.key)}">${esc(t('ov.acChange'))}</button></p>`;
    }).join('');
    const sb = cost.startBody;
    const lines: string[] = [];
    if (sb && (!opts.shortOnly || sb.status !== 'enough')) {
        const note = sb.status === 'unknown' ? '' : sb.heldCount === 0 ? t('ov.acNotOwned')
            : sb.status === 'short' ? t('ov.acStartBodyShort', { n: sb.heldCount, x: starLabel(sb.heldMax ?? 0), y: starLabel(sb.assumedLevel) })
                : t('ov.acStartBodyHint');
        lines.push(`<tr class="ac-start-row"><td><span class="ac-ref">${gearIconHtml(state.gearIconId(sb.mst))}<span>${esc(t('ov.acStartBody'))}：${esc(state.gearName(sb.mst))} ${esc(t('ov.acAssumedStar', { n: starLabel(sb.assumedLevel).slice(1) }))}</span></span>${note ? `<div class="ac-row-note dim">${esc(note)}</div>` : ''}</td><td class="gl-num">1</td><td class="gl-num">${sb.status === 'unknown' ? '—' : fmtNum(sb.heldCount)}</td><td class="gl-num">${gapCell(sb.status, 1)}</td></tr>`);
    }
    for (const row of view.rows) {
        if (opts.shortOnly && row.status === 'enough') continue;
        const { icon, name } = refLabel(state, row.kind, row.id);
        const recipes = row.kind === 's' ? view.makeOptions.get(row.id) : undefined;
        const split = row.made > 0 ? `<div class="ac-row-note dim">${esc(t('ov.acMakeSplit', { a: fmtNum(row.main), b: fmtNum(row.made) }))}</div>` : '';
        lines.push(`<tr><td><span class="ac-ref">${icon}<span>${esc(name)}</span></span>${split}${recipes ? makeButtonsHtml(state, row.id, recipes, view) : ''}</td><td class="gl-num">${fmtNum(row.need)}</td><td class="gl-num">${row.avail === null ? '—' : fmtNum(row.avail)}</td><td class="gl-num">${gapCell(row.status, row.gap, row.make)}</td></tr>`);
    }
    const notes: string[] = [];
    if (cost.reached) notes.push(t('ov.acReached'));
    else if (!cost.steps.length && sb?.status === 'short') notes.push(t('ov.acNoUpgradeButBody'));
    if (cost.steps.some(step => step.kind === 'improve')) notes.push(t('ov.acNoteOnce'));
    if (view.resolved.segments.some(seg => seg.groups.length > 1)) notes.push(t('ov.acNoteOneSet'));
    if (view.made?.plans.length) notes.push(t('ov.acNoteMake'));
    if (view.made?.incomplete ?? cost.incomplete) notes.push(t('ov.acNoteIncomplete'));
    if (!state.slotItemInventoryKnown) notes.push(t('ov.acNoteInvUnknown'));
    notes.push(t('ov.acNoteAvail'));
    const head = `<tr><th>${esc(t('ov.glColItem'))}</th><th class="gl-num">${esc(t('ov.glColNeed'))}</th><th class="gl-num">${esc(t('ov.glColAvail'))}</th><th class="gl-num">${esc(t('ov.glColShort'))}</th></tr>`;
    const table = lines.length
        ? `<div class="vl-table-wrap gl-table-wrap ac-table-wrap"><table class="vl-table gl-table ac-table"><thead>${head}</thead><tbody>${lines.join('')}</tbody></table></div>`
        : (cost.rows.length || sb) ? `<div class="ov-empty">${esc(t('ov.acAllEnough'))}</div>` : '';
    // 基本資源另計，不算進缺口項數；收合時在摘要提示缺口或不可考
    const res = view.made?.resources ?? cost.resources;
    const resAvail = res.map((_, i) => state.materialCount(i + 1));
    const resShort = res.filter((need, i) => resAvail[i] !== null && need > resAvail[i]!).length;
    const resUnknown = res.some((need, i) => need > 0 && resAvail[i] === null);
    const resHint = resShort ? `<span class="gl-short">${esc(t('ov.acResShort', { n: resShort }))}</span>`
        : resUnknown ? `<span class="gl-unknown">${esc(t('ov.acResUnknown'))}</span>` : `<span class="gl-enough">✓</span>`;
    const resRows = RES_KEYS.map(([file, key], i) => {
        const avail = resAvail[i];
        const gap = avail === null ? null : Math.max(0, res[i] - avail);
        return `<tr><td><span class="ac-ref">${matIconHtml(file, '')}<span>${esc(t(key))}</span></span></td><td class="gl-num">${fmtNum(res[i])}</td><td class="gl-num">${avail === null ? '—' : fmtNum(avail)}</td><td class="gl-num">${gapCell(gap === null ? 'unknown' : gap > 0 ? 'short' : 'enough', gap)}</td></tr>`;
    }).join('');
    const resHtml = res.some(n => n > 0)
        ? `<details class="ac-res"${opts.resOpen ? ' open' : ''}><summary><span class="ac-res-caret" aria-hidden="true"></span>${esc(t('ov.acRes'))}<span class="ac-res-sum dim">${res.map(n => fmtNum(n)).join(' / ')}</span>${resHint}</summary><div class="vl-table-wrap gl-table-wrap ac-table-wrap"><table class="vl-table gl-table ac-table"><thead>${head}</thead><tbody>${resRows}</tbody></table></div></details>`
        : '';
    return `${helperLines}${table}${resHtml}<ul class="ac-notes dim">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
}

/** 右欄標題旁的計數：只看缺口時隱藏的 ✓ 也列出件數，與主表列數一致。 */
export function calcCountText(view: CalcView): string {
    if (view.kind !== 'ok' || view.cost.status !== 'ok') return '';
    const sb = view.cost.startBody;
    const all = [...view.rows.map(row => row.status), ...(sb ? [sb.status] : [])];
    const make = all.filter(s => s === 'make').length;
    return t('ov.acCounts', {
        s: all.filter(s => s === 'short').length, u: all.filter(s => s === 'unknown').length, e: all.filter(s => s === 'enough').length,
    }) + (make ? t('ui.dotSep') + t('ov.acCountMake', { n: make }) : '');
}

/** 本體清單：持有實例（含鎖定、使用中與裝備位置）＋假設新取得（可選星級）。 */
export function bodyPanelHtml(state: GameState, gear: number, inst: CalcInstances, current: BodySel | null, cap: number): string {
    const own = inst.list.filter(item => item.mst === gear).sort((a, b) => b.level - a.level || a.id - b.id);
    const rows = own.map(item => {
        const on = current?.kind === 'held' && current.id === item.id;
        const alv = state.slotItems.get(item.id)?.alv ?? 0;
        const bits = [
            `${starLabel(item.level)} #${item.id}`,
            alv > 0 ? t('ov.acAlv', { n: alv }) : '',
            item.locked ? t('ov.acLocked') : '',
            inst.holder.has(item.id) ? t('ov.acEquippedOn', { name: inst.holder.get(item.id)! }) : '',
        ].filter(Boolean).join(t('ui.dotSep'));
        return `<li><button type="button" class="ac-body-opt${on ? ' on' : ''}" data-inst="${item.id}" aria-pressed="${on}">${esc(bits)}</button></li>`;
    }).join('');
    const assumedLevel = current?.kind === 'assumed' ? current.level : 0;
    const levels = Array.from({ length: cap + 1 }, (_, n) => `<option value="${n}"${n === assumedLevel ? ' selected' : ''}>${starLabel(n)}</option>`).join('');
    const empty = !state.slotItemInventoryKnown ? t('ov.acNoteInvUnknown') : t('ov.acNoInstances');
    return `<div class="ac-bodies">
        <div class="ac-bodies-head"><button type="button" class="rs-mini ac-bodies-back">${esc(t('ov.acBack'))}</button>${gearIconHtml(state.gearIconId(gear))}<span>${esc(t('ov.acBodiesTitle', { name: state.gearName(gear) }))}</span></div>
        ${own.length ? `<ul class="ac-bodies-list">${rows}</ul>` : `<p class="ac-note dim">${esc(empty)}</p>`}
        <div class="ac-assume${current?.kind === 'assumed' ? ' on' : ''}"><span>${esc(t('ov.acAssumeNew'))}</span><select class="rs-search ac-assume-lv" aria-label="${esc(t('ov.acAssumeNew'))}">${levels}</select><button type="button" class="rs-mini ac-assume-ok">${esc(t('ov.acUse'))}</button></div>
        <p class="ac-note dim">${esc(t('ov.acAssumeNote'))}</p>
    </div>`;
}

const pickButtonHtml = (state: GameState, gear: number | null, meta: string) => gear === null
    ? `<span class="ac-pick-name dim">${esc(t('ov.acPickGear'))}</span>`
    : `${gearIconHtml(state.gearIconId(gear))}<span class="ac-pick-name">${esc(state.gearName(gear))}</span>${meta ? `<span class="ac-pick-meta">${esc(meta)}</span>` : ''}`;

const BODY_REASON_KEYS: Record<BodyPick['reason'], string> = {
    belowCap: 'ov.acWhyBelowCap', allCapped: 'ov.acWhyAllCapped', highest: 'ov.acWhyHighest', notHeld: 'ov.acWhyNotHeld', inventoryUnknown: 'ov.acWhyUnknown',
};

export const akashiCalcSection: OverviewSection = {
    id: 'akashi-calc', titleKey: 'ov.facSubCalc',
    render(el, ctx: SectionContext) {
        const state = ctx.state;
        if (state.master.size === 0) {
            setHtml(el, `<div class="ov-empty">${esc(t('ov.glNoMaster'))}</div>`);
            ctx.onStateChange?.(() => { if (el.isConnected && ctx.state.master.size > 0) ctx.rerender(); });
            return;
        }
        const prefs = loadCalcPrefs();
        const sel = memo.get(state) ?? emptyCalcSel();
        memo.set(state, sel);
        let inst = calcInstances(state);
        let shortOnly = false;
        let resOpen = false;
        /** 自製單件明細的展開狀態（以成品型號記），重繪後保留。 */
        const makeOpen = new Set<number>();
        const reopen = new Set<string>();
        let bodyPanel: number | null = null;
        let message = '';
        let pickerOpen = false;
        let endPainted = '';

        setHtml(el, `<div class="ac">
            <p class="ov-note dim">${esc(t('ov.acIntro'))}</p>
            <div class="ov-toolbar ac-bar">
                <div class="ac-field"><span class="ac-lbl" id="ac-lbl-start">${esc(t('ov.acStart'))}</span><button type="button" class="ac-pick ac-start" aria-haspopup="dialog" aria-labelledby="ac-lbl-start ac-start-v"><span class="ac-pick-v" id="ac-start-v"></span></button><button type="button" class="rs-mini ac-body-btn">${esc(t('ov.acChangeBody'))}</button></div>
                <span class="ac-arrow" aria-hidden="true">→</span>
                <div class="ac-field"><span class="ac-lbl" id="ac-lbl-target">${esc(t('ov.acTarget'))}</span><button type="button" class="ac-pick ac-target" aria-haspopup="dialog" aria-labelledby="ac-lbl-target ac-target-v"><span class="ac-pick-v" id="ac-target-v"></span></button></div>
                <label class="ac-field"><span class="ac-lbl">${esc(t('ov.acEnd'))}</span><select class="rs-search ac-end"></select></label>
                <label class="ac-field"><span class="ac-lbl">${esc(t('ov.acStrategy'))}</span><select class="rs-search ac-strategy">${STRATEGIES.map(s =>
            `<option value="${s}"${s === prefs.strategy ? ' selected' : ''}>${esc(t(STRATEGY_KEYS[s]))}</option>`).join('')}</select></label>
                <label class="ac-check"><input type="checkbox" class="ac-show-steps"${prefs.showSteps ? ' checked' : ''}>${esc(t('ov.acShowSteps'))}</label>
            </div>
            <div class="ac-route"></div>
            <div class="ac-cols${prefs.showSteps ? '' : ' ac-nosteps'}">
                <section class="ac-steps-col" aria-labelledby="ac-steps-h"><h3 class="ov-subhead" id="ac-steps-h">${esc(t('ov.acStepsTitle'))}</h3><div class="ac-steps"></div></section>
                <section class="ac-side" aria-labelledby="ac-side-h"><div class="ac-side-head"><h3 class="ov-subhead" id="ac-side-h">${esc(t('ov.acNeedTitle'))}</h3><span class="ac-count dim" aria-live="polite"></span><label class="ac-check ac-short-only"><input type="checkbox" class="ac-short">${esc(t('ov.acShortOnly'))}</label></div><div class="ac-side-body"></div></section>
            </div>
        </div>`);
        const q = <T extends HTMLElement>(selector: string) => el.querySelector<T>(selector)!;
        const capOf = calcCapOf(state);

        /** 星級選單就地更新：範圍變了才換選項，否則只改選取值。 */
        const syncEnd = (view: CalcView) => {
            const select = q<HTMLSelectElement>('.ac-end');
            let lo = 0;
            let hi = 0;
            let disabled = true;
            if (view.kind === 'ok') {
                const route = view.route;
                const last = route.hops[route.hops.length - 1];
                const target = last ? last.to : route.start;
                lo = last ? last.star ?? 0 : view.bodyLevel;
                // 沒有後續改修配方的更新終點不開放升星（不推定上限）
                hi = last && !hasStages(target) ? lo : Math.max(lo, capOf(target));
                disabled = hi === lo;
            }
            const sig = `${lo}-${hi}-${disabled}`;
            if (sig !== endPainted) {
                setHtml(select, Array.from({ length: hi - lo + 1 }, (_, i) => `<option value="${lo + i}">${starLabel(lo + i)}</option>`).join(''));
                select.disabled = disabled;
                endPainted = sig;
            }
            const value = String(view.kind === 'ok' ? Math.min(hi, Math.max(lo, view.end)) : lo);
            for (const option of select.options) option.selected = option.value === value;
        };

        const routeNoteHtml = (view: CalcView): string => {
            const parts: string[] = [];
            if (message) parts.push(`<p class="ac-msg" role="status">${esc(message)}</p>`);
            if (view.kind === 'ok') {
                const why = sel.bodySource === 'manual' ? t('ov.acWhyManual') : sel.bodyReason ? t(BODY_REASON_KEYS[sel.bodyReason]) : '';
                const bodyText = view.body.kind === 'held'
                    ? `${t('ov.acHeldStar', { n: starLabel(view.bodyLevel).slice(1) })} #${view.body.instance.id}` : t('ov.acAssumedStar', { n: starLabel(view.bodyLevel).slice(1) });
                const line = [why ? t('ov.acBodyLine', { body: bodyText, why }) : bodyText];
                if (!view.route.hops.length && sel.endStar < view.bodyLevel) line.push(t('ov.acAboveEnd', { n: starLabel(view.bodyLevel), end: starLabel(sel.endStar) }));
                parts.push(`<p class="ac-route-line dim">${esc(line.join(t('ui.dotSep')))}</p>`);
                // 直接升星時，可一鍵改成該裝備的更新目標
                if (!view.route.hops.length) {
                    const ups = [...new Map(BLOCKS.filter(b => b.gear === view.route.start).flatMap(b => b.upgrades).map(u => [`${u.to}:${u.star}`, u])).values()];
                    if (ups.length) {
                        parts.push(`<p class="ac-ups"><span class="dim">${esc(t('ov.acUpgradeTo'))}</span>${ups.map(u =>
                            `<button type="button" class="rs-mini ac-up" data-to="${u.to}" data-star="${u.star ?? ''}">${gearIconHtml(state.gearIconId(u.to))}${esc(state.gearName(u.to))}${u.star ? ` ★+${u.star}` : ''}</button>`).join('')}</p>`);
                    }
                }
            }
            return parts.join('');
        };

        /** 只重畫結果（步驟、右欄、計數、按鈕摘要、星級選單），不重建控制項。 */
        const refresh = () => {
            const view = evaluateCalc(state, sel, prefs.strategy, inst.list);
            const route = sel.route;
            const last = route?.hops[route.hops.length - 1];
            const startMeta = view.kind === 'ok'
                ? t(view.body.kind === 'held' ? 'ov.acHeldStar' : 'ov.acAssumedStar', { n: starLabel(view.bodyLevel).slice(1) }) : '';
            setHtml(q('#ac-start-v'), pickButtonHtml(state, route?.start ?? null, startMeta));
            setHtml(q('#ac-target-v'), pickButtonHtml(state, route ? last?.to ?? route.start : null, ''));
            q<HTMLButtonElement>('.ac-bar .ac-body-btn').disabled = !route;
            syncEnd(view);
            setHtml(q('.ac-route'), routeNoteHtml(view));
            setHtml(q('.ac-steps'), calcStepsHtml(state, view, makeOpen));
            q('.ac-count').textContent = calcCountText(view);
            setHtml(q('.ac-side-body'), bodyPanel !== null
                ? bodyPanelHtml(state, bodyPanel, inst, sel.route?.start === bodyPanel ? sel.body : null, capOf(bodyPanel))
                : calcSideHtml(state, view, { shortOnly, resOpen, reopen }));
        };

        const setGear = (gear: number) => {
            inst = calcInstances(state);
            if (!applyShortcut(state, sel, gear, inst.list)) message = t('ov.acNoRecipe', { name: state.gearName(gear) });
            else { message = ''; reopen.clear(); bodyPanel = null; }
            refresh();
        };

        const openPicker = (mode: PickerMode, trigger: HTMLElement) => {
            inst = calcInstances(state);
            const route = sel.route;
            pickerOpen = true;
            openCalcPicker({
                mode, state, instances: inst.list, pins: loadImprovePins(), host: el, trigger,
                current: { route, start: route?.start ?? null, target: route ? route.hops[route.hops.length - 1]?.to ?? route.start : null },
                confirmStart: gear => {
                    const plan = planStartSwitch(state, sel, gear, inst.list);
                    return plan.kind === 'toTarget' && plan.adjust ? t('ov.acEndAdjust', { n: starLabel(plan.end) }) : null;
                },
                onClose: () => { pickerOpen = false; inst = calcInstances(state); refresh(); },
                onPick: (result: PickerResult) => {
                    message = '';
                    if (result.kind === 'route') {
                        if (applyRoute(state, sel, result.route, inst.list)) { reopen.clear(); bodyPanel = null; }
                    } else {
                        const gear = result.gear;
                        // 同起點只開本體清單；可通往目前目標時保留目標；否則改算該裝備（重設目標）
                        const plan = planStartSwitch(state, sel, gear, inst.list);
                        if (!applyStartSwitch(state, sel, gear, plan, inst.list)) message = t('ov.acNoRecipe', { name: state.gearName(gear) });
                        else if (plan.kind !== 'same') reopen.clear();
                        bodyPanel = sel.route?.start === gear ? gear : null;
                    }
                    refresh();
                },
            });
        };

        el.addEventListener('click', event => {
            const target = event.target as HTMLElement;
            const button = target.closest<HTMLButtonElement>('button');
            if (!button || !el.contains(button) || button.closest('.ac-dlg')) return;
            if (button.classList.contains('ac-start')) { openPicker('start', button); return; }
            if (button.classList.contains('ac-target')) { openPicker('target', button); return; }
            if (button.classList.contains('ac-body-btn')) {
                if (!sel.route) return;
                inst = calcInstances(state);
                bodyPanel = sel.route.start;
                refresh();
                q<HTMLElement>('.ac-bodies-back')?.focus({ preventScroll: true });
                return;
            }
            if (button.classList.contains('ac-bodies-back')) {
                bodyPanel = null;
                refresh();
                q<HTMLButtonElement>('.ac-bar .ac-body-btn').focus({ preventScroll: true });
                return;
            }
            if (button.classList.contains('ac-body-opt')) {
                sel.body = { kind: 'held', id: Number(button.dataset.inst) };
                sel.bodySource = 'manual';
                sel.awaiting = false;
                bodyPanel = null;
                refresh();
                return;
            }
            if (button.classList.contains('ac-assume-ok')) {
                sel.body = { kind: 'assumed', level: Number(q<HTMLSelectElement>('.ac-assume-lv').value) || 0 };
                sel.bodySource = 'manual';
                sel.awaiting = false;
                bodyPanel = null;
                refresh();
                return;
            }
            if (button.classList.contains('ac-q-opt')) {
                sel.picks.set(button.dataset.seg!, Number(button.dataset.block));
                reopen.delete(button.dataset.seg!);
                refresh();
                return;
            }
            if (button.classList.contains('ac-make-opt')) {
                const gear = Number(button.dataset.gear);
                const start = Number(button.dataset.start);
                if (start) sel.make.set(gear, start);
                else sel.make.delete(gear);
                refresh();
                // 右欄已重畫，焦點回到同一顆按鈕
                q<HTMLElement>(`.ac-make-opt[data-gear="${gear}"][data-start="${start}"]`)?.focus({ preventScroll: true });
                return;
            }
            if (button.classList.contains('ac-reopen')) {
                reopen.add(button.dataset.seg!);
                refresh();
                q<HTMLElement>('.ac-q-opt')?.focus({ preventScroll: true });
                return;
            }
            if (button.classList.contains('ac-q-cancel')) { reopen.delete(button.dataset.seg!); refresh(); return; }
            if (button.classList.contains('ac-up') && sel.route) {
                const star = button.dataset.star === '' ? null : Number(button.dataset.star);
                const route = calcRoutesTo(Number(button.dataset.to)).find(r => r.start === sel.route!.start && r.hops.length === 1 && r.hops[0].star === star);
                if (route && applyRoute(state, sel, route, inst.list)) { reopen.clear(); message = ''; }
                refresh();
            }
        });
        el.addEventListener('change', event => {
            const target = event.target as HTMLElement;
            if (target.classList.contains('ac-end')) {
                sel.endStar = Number((target as HTMLSelectElement).value);
                refresh();
            } else if (target.classList.contains('ac-strategy')) {
                prefs.strategy = (target as HTMLSelectElement).value as AkashiStrategy;
                saveJsonPrefs(CALC_PREFS_KEY, prefs);
                refresh();
            } else if (target.classList.contains('ac-show-steps')) {
                prefs.showSteps = (target as HTMLInputElement).checked;
                q('.ac-cols').classList.toggle('ac-nosteps', !prefs.showSteps);
                saveJsonPrefs(CALC_PREFS_KEY, prefs);
            } else if (target.classList.contains('ac-short')) {
                shortOnly = (target as HTMLInputElement).checked;
                refresh();
            }
        });
        el.addEventListener('toggle', event => {
            const details = event.target as HTMLDetailsElement;
            if (details.classList?.contains('ac-res')) resOpen = details.open;
            else if (details.classList?.contains('ac-make-detail')) {
                if (details.open) makeOpen.add(Number(details.dataset.gear));
                else makeOpen.delete(Number(details.dataset.gear));
            }
        }, true);
        // 工廠從日程捷徑交來的裝備（子頁已掛載後的第二次、第三次也走這裡）
        el.addEventListener(AKASHI_CALC_GEAR_EVENT, event => {
            const gear = Number((event as CustomEvent<{ gear: number }>).detail?.gear);
            if (Number.isSafeInteger(gear) && gear > 0) setGear(gear);
        });
        // 封包更新：只重算；本體清單或選擇器開著時不動，關閉時才套用
        ctx.onStateChange?.(() => {
            if (!el.isConnected) return;
            inst = calcInstances(state);
            onInventoryLoaded(state, sel, inst.list);
            if (pickerOpen || bodyPanel !== null) return;
            refresh();
        });

        const gear = takeGearParam();
        if (gear !== null) setGear(gear);
        else refresh();
    },
};

const memo = new WeakMap<GameState, CalcSel>();
