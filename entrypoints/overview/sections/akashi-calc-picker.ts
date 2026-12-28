// 改修試算的起點／目標選擇器：同一套雙欄 <dialog>（左欄情境＋9 大類，右欄細類晶片＋listbox）。
//
// 清單由下面匯出的純函式產生（只吃 GameState、實例清單與查詢條件），測試直接共用；本檔其餘部分只管 DOM 與鍵盤。
// 開啟時一次算好全部路線排序，對話框開著時不因封包重建（docs/akashi-cost-plan.md「選擇器的狀態保留」）。
import type { GameState } from '@/utils/state';
import { t } from '@/utils/ui-i18n';
import { AKASHI_COST_BLOCKS } from '@/utils/akashi-cost-data';
import {
    pickDefaultBody, rankRoutes, routesTo, type CostRoute, type GearInstance, type RankedRoute,
} from '@/utils/akashi-cost';
import { akashiMaxLevel } from '@/utils/akashi-schedule';
import { AKASHI_CATEGORIES, akashiCategoryOf, compareGearBookOrder, type AkashiCategoryId } from '@/utils/akashi-categories';
import { gearMatchesQuery } from '@/utils/name-search';
import { esc, gearIconHtml, pinIconHtml } from '../lib';
import { setHtml } from '@/utils/safe-html';

export type PickerMode = 'target' | 'start';
/** 'ctx'＝情境分類（目標選擇器：目前起點可達；起點選擇器：可通往目前目標）。 */
export type PickerCat = 'ctx' | 'all' | AkashiCategoryId;

const BLOCKS = AKASHI_COST_BLOCKS;
/** 有普通改修配方的裝備（全部起點都有，見 tests/akashi-calc.test.ts）。 */
const START_GEARS: readonly number[] = [...new Set(BLOCKS.map(block => block.gear))];
/** 可當目標的裝備：有普通改修配方，或是某個更新的產出。 */
const TARGET_GEARS: readonly number[] = [...new Set([...START_GEARS, ...BLOCKS.flatMap(block => block.upgrades.map(up => up.to))])];
const routeCache = new Map<number, CostRoute[]>();

/** 終點為 target 的全部路線（配方是靜態資料，結果可快取）。 */
export function calcRoutesTo(target: number): CostRoute[] {
    let routes = routeCache.get(target);
    if (!routes) {
        routes = routesTo(target, BLOCKS).routes;
        routeCache.set(target, routes);
    }
    return routes;
}

export const calcCapOf = (state: Pick<GameState, 'remodelMaxLevel'>) =>
    (gear: number): number => akashiMaxLevel(gear, state.remodelMaxLevel(gear))?.cap ?? 10;

/** 路線識別：起點、各跳目標與產出星級；不用文字或序號比對。 */
export const routeKey = (route: CostRoute): string =>
    `${route.start}${route.hops.map(hop => `>${hop.to}:${hop.star ?? '?'}`).join('')}`;

/** 同一目標的路線依可執行優先排序（預設本體同 pickDefaultBody 規則）。 */
export function rankedRoutesFor(state: GameState, target: number, instances: readonly GearInstance[]): RankedRoute[] {
    const capOf = calcCapOf(state);
    const known = state.slotItemInventoryKnown;
    return rankRoutes(calcRoutesTo(target),
        route => pickDefaultBody(route.start, capOf(route.start), route.hops.length ? 'upgrade' : 'improve', instances, known), capOf);
}

const starLabel = (n: number) => (n >= 10 ? '★MAX' : `★${n}`);
export { starLabel };

const bookCompare = (state: GameState) => (a: number, b: number) =>
    compareGearBookOrder(a, state.gearSortNo(a), b, state.gearSortNo(b));

const idQuery = (query: string): number | null => {
    const m = query.trim().match(/^#?(\d+)$/);
    return m ? Number(m[1]) : null;
};
const gearHit = (state: GameState, gear: number, query: string) =>
    idQuery(query) === gear || gearMatchesQuery(gear, query, state.gearNameJa(gear));

/**
 * held／pins 是頂列快速篩選（null／省略＝不篩）：held 為持有裝備的 master id（含鎖定與裝備中），
 * pins 為改修日程的釘選清單。與關鍵字、大類、細類取交集，分類計數也一併反映。
 */
export interface PickerQuery {
    query: string; cat: PickerCat; sub: number | null;
    held?: ReadonlySet<number> | null; pins?: ReadonlySet<number> | null;
}
export interface TargetEntry { gear: number; routes: RankedRoute[]; byPredecessor: boolean }
/** toTarget：可通往目前目標的起點（第一組）；其餘為「改算其他裝備」（第二組）。 */
export interface StartEntry { gear: number; held: number; best: number | null; toTarget: boolean }
export interface PickerList<E> {
    entries: E[];
    /** 各分類在目前關鍵字下的不重複裝備種數（'all'＝全部）。 */
    counts: Map<PickerCat, number>;
    /** 選中大類內實際出現的 api_type[2]（≥2 種才顯示細類晶片）。 */
    subs: number[];
}

/** 路線上「目標以外」的裝備；直接升星就是起點本身。 */
const pathGears = (route: CostRoute): number[] => {
    const all = [route.start, ...route.hops.map(hop => hop.to)];
    return all.slice(0, Math.max(1, all.length - 1));
};

/**
 * 目標選擇器的清單。ranked 為全部目標的排序路線（開啟時算一次）。
 * 有關鍵字時目標名稱直接命中在前、只命中沿途前身在後（只留命中的路線）；沒有關鍵字時依原始類別、圖鑑順。
 */
export function targetPickerList(
    state: GameState,
    ranked: ReadonlyMap<number, RankedRoute[]>,
    q: PickerQuery,
    ctxStart: number | null,
): PickerList<TargetEntry> {
    const query = q.query.trim();
    const found: TargetEntry[] = [];
    for (const [gear, routes] of ranked) {
        if (!routes.length) continue;
        if (!query || gearHit(state, gear, query)) { found.push({ gear, routes, byPredecessor: false }); continue; }
        const viaPred = routes.filter(r => pathGears(r.route).some(g => g !== gear && gearHit(state, g, query)));
        if (viaPred.length) found.push({ gear, routes: viaPred, byPredecessor: true });
    }
    // 快速篩選：目標本身或任一路線起點符合即保留
    const hitTarget = (set: ReadonlySet<number> | null | undefined, e: TargetEntry) =>
        !set || set.has(e.gear) || e.routes.some(r => set.has(r.route.start));
    const matched = found.filter(e => hitTarget(q.held, e) && hitTarget(q.pins, e));
    const ctxOf = (entry: TargetEntry): TargetEntry | null => {
        if (ctxStart === null) return null;
        const routes = entry.routes.filter(r => pathGears(r.route).includes(ctxStart));
        return routes.length ? { ...entry, routes } : null;
    };
    const counts = new Map<PickerCat, number>([['all', matched.length], ['ctx', matched.filter(e => ctxOf(e)).length]]);
    for (const cat of AKASHI_CATEGORIES) counts.set(cat.id, 0);
    for (const entry of matched) {
        const id = akashiCategoryOf(state.gearCatId(entry.gear)).id;
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    let entries = q.cat === 'ctx' ? matched.map(ctxOf).filter((e): e is TargetEntry => e !== null)
        : q.cat === 'all' ? matched : matched.filter(e => akashiCategoryOf(state.gearCatId(e.gear)).id === q.cat);
    const subs = q.cat === 'ctx' || q.cat === 'all' ? [] : [...new Set(entries.map(e => state.gearCatId(e.gear)))].sort((a, b) => a - b);
    if (q.sub !== null && subs.includes(q.sub)) entries = entries.filter(e => state.gearCatId(e.gear) === q.sub);
    const book = bookCompare(state);
    entries.sort((a, b) => query
        ? Number(a.byPredecessor) - Number(b.byPredecessor) || book(a.gear, b.gear)
        : state.gearCatId(a.gear) - state.gearCatId(b.gear) || book(a.gear, b.gear));
    return { entries, counts, subs: subs.length >= 2 ? subs : [] };
}

/** 起點選擇器的清單：持有件數與最高星級含鎖定與裝備中（不與可消耗量混用）。 */
export function startPickerList(
    state: GameState,
    instances: readonly GearInstance[],
    q: PickerQuery,
    ctxTarget: number | null,
): PickerList<StartEntry> {
    const query = q.query.trim();
    const ctx = new Set(ctxTarget === null ? [] : calcRoutesTo(ctxTarget).map(r => r.start));
    const held = new Map<number, { n: number; best: number }>();
    for (const inst of instances) {
        const prev = held.get(inst.mst);
        held.set(inst.mst, { n: (prev?.n ?? 0) + 1, best: Math.max(prev?.best ?? 0, inst.level) });
    }
    const matched = START_GEARS
        .filter(gear => (!query || gearHit(state, gear, query)) && (!q.held || q.held.has(gear)) && (!q.pins || q.pins.has(gear)))
        .map(gear => ({ gear, held: held.get(gear)?.n ?? 0, best: held.get(gear)?.best ?? null, toTarget: ctx.has(gear) }));
    const counts = new Map<PickerCat, number>([['all', matched.length], ['ctx', matched.filter(e => ctx.has(e.gear)).length]]);
    for (const cat of AKASHI_CATEGORIES) counts.set(cat.id, 0);
    for (const entry of matched) {
        const id = akashiCategoryOf(state.gearCatId(entry.gear)).id;
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    let entries = q.cat === 'ctx' ? matched.filter(e => ctx.has(e.gear))
        : q.cat === 'all' ? matched : matched.filter(e => akashiCategoryOf(state.gearCatId(e.gear)).id === q.cat);
    const subs = q.cat === 'ctx' || q.cat === 'all' ? [] : [...new Set(entries.map(e => state.gearCatId(e.gear)))].sort((a, b) => a - b);
    if (q.sub !== null && subs.includes(q.sub)) entries = entries.filter(e => state.gearCatId(e.gear) === q.sub);
    const book = bookCompare(state);
    // 先第一組（可通往目前目標）再第二組，組內維持原本的類別、圖鑑順
    entries.sort((a, b) => Number(b.toTarget) - Number(a.toTarget)
        || (query ? 0 : state.gearCatId(a.gear) - state.gearCatId(b.gear)) || book(a.gear, b.gear));
    return { entries, counts, subs: subs.length >= 2 ? subs : [] };
}

/** 開啟時的預設分類：情境內有 ≥2 種（目標選擇器為 ≥2 條路線）就停在情境，否則目前裝備所屬大類。 */
export function defaultPickerCat(
    state: GameState,
    mode: PickerMode,
    ranked: ReadonlyMap<number, RankedRoute[]>,
    current: { start: number | null; target: number | null },
): PickerCat {
    if (mode === 'target') {
        if (current.start !== null) {
            const n = targetPickerList(state, ranked, { query: '', cat: 'ctx', sub: null }, current.start).entries
                .reduce((sum, e) => sum + e.routes.length, 0);
            if (n >= 2) return 'ctx';
        }
        return current.target !== null ? akashiCategoryOf(state.gearCatId(current.target)).id : 'all';
    }
    if (current.target !== null && new Set(calcRoutesTo(current.target).map(r => r.start)).size >= 2) return 'ctx';
    return current.start !== null ? akashiCategoryOf(state.gearCatId(current.start)).id : 'all';
}

/** 路線的取得方式（選項文字）：直接升星，或「前身 → … → 目標 ★+N」（無星級加成不寫）。 */
export function routePathText(state: GameState, route: CostRoute): string {
    if (!route.hops.length) return t('ov.acRouteDirect');
    return [state.gearName(route.start), ...route.hops.map(hop => `${state.gearName(hop.to)}${hop.star ? ` ★+${hop.star}` : ''}`)].join(' → ');
}

/** 路線的本體與次數提示。 */
export function routeOpsText(rr: RankedRoute): string {
    if (rr.body.kind === 'held') return t('ov.acRouteHeld', { n: starLabel(rr.body.instance.level), id: rr.body.instance.id, ops: rr.ops });
    return t(rr.body.reason === 'inventoryUnknown' ? 'ov.acRouteInvUnknown' : 'ov.acRouteAssumed', { ops: rr.ops });
}

// ---------------------------------------------------------------------------
// 對話框
// ---------------------------------------------------------------------------

export type PickerResult = { kind: 'route'; route: CostRoute } | { kind: 'start'; gear: number };
export interface PickerOpen {
    mode: PickerMode;
    state: GameState;
    instances: readonly GearInstance[];
    current: { route: CostRoute | null; start: number | null; target: number | null };
    /** 改修日程的釘選清單（頂列「釘選」快速篩選用）。 */
    pins: readonly number[];
    host: HTMLElement;
    trigger: HTMLElement;
    /** 起點選擇器：選了這個起點會改動目標星級時回傳提示文字，先在對話框確認才套用；不需確認回 null。 */
    confirmStart?(gear: number): string | null;
    onPick(result: PickerResult): void;
    onClose(): void;
}

let dialogSeq = 0;

/** 開啟選擇器。對話框只在開啟時建一次，之後只換清單與分類計數。 */
export function openCalcPicker(o: PickerOpen): HTMLDialogElement {
    const { state, mode } = o;
    const uid = `acp${++dialogSeq}`;
    const ranked = new Map<number, RankedRoute[]>();
    if (mode === 'target') for (const gear of TARGET_GEARS) ranked.set(gear, rankedRoutesFor(state, gear, o.instances));
    const initialCat = defaultPickerCat(state, mode, ranked, o.current);
    const q: PickerQuery = { query: '', cat: initialCat, sub: null };
    // 快速篩選只在本次開啟有效，不存偏好
    const heldSet = new Set(o.instances.map(item => item.mst));
    const pinSet = new Set(o.pins);
    const invKnown = state.slotItemInventoryKnown;
    let heldOn = false;
    let pinsOn = false;
    /** 等待確認的起點（目標星級將調整）。 */
    let pending: number | null = null;
    // 尚未手動點分類就輸入關鍵字時自動跨類搜尋；點過分類後關鍵字與分類取交集。
    let catTouched = false;
    // 目前的路線（起點）在清單內就先反白它，避免按 Enter 換掉已選路線
    let active: string | null = mode === 'target'
        ? (o.current.route ? `${uid}-r-${routeKey(o.current.route)}` : null)
        : (o.current.start !== null ? `${uid}-s-${o.current.start}` : null);
    let firstPaint = true;
    const optionValue = new Map<string, PickerResult>();

    const dlg = document.createElement('dialog');
    dlg.className = 'ac-dlg';
    dlg.setAttribute('aria-labelledby', `${uid}-title`);
    const titleKey = mode === 'target' ? 'ov.acPickTarget' : 'ov.acPickStart';
    setHtml(dlg, `<div class="ac-dlg-shell">
        <div class="ac-dlg-head">
            <h3 class="ac-dlg-title" id="${uid}-title">${esc(t(titleKey))} <span class="ac-dlg-n dim"></span></h3>
            <div class="ac-dlg-search-row">
                <input class="rs-search ac-dlg-search" type="search" autocomplete="off" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="${uid}-list" placeholder="${esc(t('ov.acPickSearch'))}" aria-label="${esc(t('ov.acPickSearchLabel'))}">
                <button type="button" class="rs-mini ac-dlg-qf ac-dlg-held" aria-pressed="false"${invKnown ? '' : ' disabled'} title="${esc(invKnown ? t(mode === 'target' ? 'ov.acQfHeldTipTarget' : 'ov.acQfHeldTipStart') : t('ov.acQfHeldOff'))}">${esc(t('ov.acQfHeld'))}</button>
                <button type="button" class="rs-mini ac-dlg-qf ac-dlg-pins" aria-pressed="false"${pinSet.size ? '' : ' disabled'} title="${esc(pinSet.size ? t(mode === 'target' ? 'ov.acQfPinsTipTarget' : 'ov.acQfPinsTipStart') : t('ov.acQfPinsOff'))}">${pinIconHtml('ac-dlg-pin')}${esc(t('ov.acQfPins'))}</button>
                <button type="button" class="rs-mini ac-dlg-close">${esc(t('ov.acCancel'))}</button>
            </div>
        </div>
        <div class="ac-dlg-body">
            <div class="ac-dlg-cats" role="group" aria-label="${esc(t('ov.acCatLabel'))}"></div>
            <div class="ac-dlg-main">
                <div class="ac-dlg-chips" role="group" aria-label="${esc(t('ov.acSubLabel'))}" hidden></div>
                <div class="ac-dlg-status" role="status"></div>
                <div class="ac-dlg-confirm" hidden><span class="ac-dlg-confirm-msg"></span><button type="button" class="rs-mini ac-dlg-confirm-ok">${esc(t('ov.acConfirm'))}</button><button type="button" class="rs-mini ac-dlg-confirm-no">${esc(t('ov.acCancel'))}</button></div>
                <div class="ac-dlg-list" id="${uid}-list" role="listbox" aria-label="${esc(t(titleKey))}"></div>
            </div>
        </div>
    </div>`);
    o.host.append(dlg);
    const search = dlg.querySelector<HTMLInputElement>('.ac-dlg-search')!;
    const cats = dlg.querySelector<HTMLElement>('.ac-dlg-cats')!;
    const chips = dlg.querySelector<HTMLElement>('.ac-dlg-chips')!;
    const status = dlg.querySelector<HTMLElement>('.ac-dlg-status')!;
    const list = dlg.querySelector<HTMLElement>('.ac-dlg-list')!;
    const confirmBox = dlg.querySelector<HTMLElement>('.ac-dlg-confirm')!;

    const ctxKey = mode === 'target' ? 'ov.acCatCtxTarget' : 'ov.acCatCtxStart';
    const catButtons = (counts: Map<PickerCat, number>) => {
        const items: { cat: PickerCat; label: string; icon: string }[] = [
            { cat: 'ctx', label: t(ctxKey), icon: '' },
            { cat: 'all', label: t('ov.acCatAll'), icon: '' },
            ...AKASHI_CATEGORIES.map(cat => ({ cat: cat.id as PickerCat, label: t(cat.labelKey), icon: cat.icon ? gearIconHtml(cat.icon) : '<span class="ip-grp-glyph" aria-hidden="true">⋯</span>' })),
        ];
        return items.map(({ cat, label, icon }) => {
            const n = counts.get(cat) ?? 0;
            const on = q.cat === cat;
            // 0 筆淡化停用；目前選中者保留以便切回
            return `<button type="button" class="ac-dlg-cat${cat === 'ctx' ? ' ac-dlg-ctx' : ''}${on ? ' on' : ''}" data-cat="${cat}" aria-pressed="${on}"${n === 0 && !on ? ' disabled' : ''}>${icon}<span class="ac-dlg-cat-name">${esc(label)}</span><b>${n}</b></button>`;
        }).join('');
    };

    const optHtml = (id: string, labelledBy: string, inner: string, cls = '') =>
        `<div class="ac-opt${cls}" role="option" id="${id}" aria-selected="false" aria-labelledby="${labelledBy}">${inner}</div>`;

    const targetListHtml = (entries: TargetEntry[]): string => {
        let lastCat = -1;
        const sectioned = !q.query.trim() && q.sub === null;
        return entries.map(entry => {
            const cat = state.gearCatId(entry.gear);
            const sec = sectioned && cat !== lastCat ? `<div class="ac-dlg-sec" aria-hidden="true">${esc(state.gearCatName(cat) || `#${cat}`)}</div>` : '';
            lastCat = cat;
            const gid = `${uid}-g-${entry.gear}`;
            const name = `<span class="ac-opt-gear" id="${gid}">${gearIconHtml(state.gearIconId(entry.gear))}<span class="ac-opt-name">${esc(state.gearName(entry.gear))}</span><span class="ac-opt-id dim">#${entry.gear}</span></span>`;
            const routeOpt = (rr: RankedRoute, index: number, sub: boolean) => {
                const id = `${uid}-r-${routeKey(rr.route)}`;
                optionValue.set(id, { kind: 'route', route: rr.route });
                const badge = index === 0 && rr.badge ? `<span class="ac-badge">${esc(t(rr.badge === 'closest' ? 'ov.acBadgeClosest' : 'ov.acBadgeScratch'))}</span>` : '';
                const body = `<span class="ac-opt-route" id="${id}-p">${esc(routePathText(state, rr.route))}</span><span class="ac-opt-ops dim" id="${id}-o">${esc(routeOpsText(rr))}</span>${badge}`;
                return optHtml(id, `${gid} ${id}-p ${id}-o`, sub ? body : `${name}${body}`, sub ? ' ac-sub' : '');
            };
            if (entry.routes.length === 1) return sec + routeOpt(entry.routes[0], 0, false);
            // 多條路線：非選項的標題列（可點，等同採用第一條）＋各路線選項
            return `${sec}<div class="ac-dlg-ghead" data-first="${uid}-r-${routeKey(entry.routes[0].route)}">${name}<span class="dim">${esc(t('ov.acPickRoutes', { n: entry.routes.length }))}</span></div>${entry.routes.map((rr, i) => routeOpt(rr, i, true)).join('')}`;
        }).join('');
    };

    const startListHtml = (entries: StartEntry[]): string => {
        let lastCat = -1;
        const sectioned = !q.query.trim() && q.sub === null;
        const row = (entry: StartEntry) => {
            const cat = state.gearCatId(entry.gear);
            const sec = sectioned && cat !== lastCat ? `<div class="ac-dlg-sec" aria-hidden="true">${esc(state.gearCatName(cat) || `#${cat}`)}</div>` : '';
            lastCat = cat;
            const id = `${uid}-s-${entry.gear}`;
            optionValue.set(id, { kind: 'start', gear: entry.gear });
            const heldText = !state.slotItemInventoryKnown ? t('ov.acWhyUnknown')
                : entry.held > 0 ? t('ov.acHeldSummary', { n: entry.held, x: starLabel(entry.best ?? 0) }) : t('ov.acNotOwned');
            return sec + optHtml(id, `${id}-n ${id}-h`, `<span class="ac-opt-gear" id="${id}-n">${gearIconHtml(state.gearIconId(entry.gear))}<span class="ac-opt-name">${esc(state.gearName(entry.gear))}</span><span class="ac-opt-id dim">#${entry.gear}</span></span><span class="ac-opt-ops dim" id="${id}-h">${esc(heldText)}</span>`);
        };
        // 沒有目前目標時不分組；有目標時分「可通往目前目標」與「改算其他裝備」兩組，標題不是選項
        if (o.current.target === null) return entries.map(row).join('');
        const group = (key: 'to' | 'other', items: StartEntry[]) => {
            if (!items.length) return '';
            lastCat = -1;
            const hid = `${uid}-grp-${key}`;
            const head = key === 'to' ? t('ov.acGrpToTarget') : t('ov.acGrpOther');
            const note = key === 'to' ? t('ov.acGrpToTargetNote') : t('ov.acGrpOtherNote');
            return `<div class="ac-dlg-grp" role="group" aria-labelledby="${hid}"><div class="ac-dlg-grp-h" id="${hid}"><b>${esc(head)}</b><span class="dim">${esc(note)}</span></div>${items.map(row).join('')}</div>`;
        };
        return group('to', entries.filter(e => e.toTarget)) + group('other', entries.filter(e => !e.toTarget));
    };

    const options = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    const listTop = () => list.querySelector<HTMLElement>('.ac-dlg-sec')?.offsetHeight ?? 0;
    const setActive = (id: string | null, scroll = true) => {
        active = id;
        for (const opt of options()) {
            const on = opt.id === id;
            opt.classList.toggle('on', on);
            opt.setAttribute('aria-selected', String(on));
        }
        if (id) search.setAttribute('aria-activedescendant', id);
        else search.removeAttribute('aria-activedescendant');
        const opt = id ? dlg.querySelector<HTMLElement>(`[id="${id}"]`) : null;
        if (!opt || !scroll) return;
        // 扣掉黏附分段標題的實際高度，向上捲動時反白列第一行也看得到
        const top = opt.offsetTop - listTop();
        if (top < list.scrollTop) list.scrollTop = top;
        else if (opt.offsetTop + opt.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = opt.offsetTop + opt.offsetHeight - list.clientHeight;
    };

    const setPending = (gear: number | null, message = '') => {
        pending = gear;
        confirmBox.hidden = gear === null;
        confirmBox.querySelector('.ac-dlg-confirm-msg')!.textContent = message;
    };

    const paint = (resetActive: boolean) => {
        optionValue.clear();
        setPending(null);
        q.held = heldOn ? heldSet : null;
        q.pins = pinsOn ? pinSet : null;
        const result = mode === 'target'
            ? targetPickerList(state, ranked, q, o.current.start)
            : startPickerList(state, o.instances, q, o.current.target);
        const catScroll = [cats.scrollTop, cats.scrollLeft];
        setHtml(cats, catButtons(result.counts));
        [cats.scrollTop, cats.scrollLeft] = catScroll;
        cats.querySelector<HTMLElement>('.ac-dlg-cat.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        chips.hidden = result.subs.length === 0;
        setHtml(chips, result.subs.length ? [null, ...result.subs].map(sub => {
            const on = q.sub === sub || (sub === null && (q.sub === null || !result.subs.includes(q.sub)));
            return `<button type="button" class="rs-mini ac-dlg-chip${on ? ' on' : ''}" data-sub="${sub ?? ''}" aria-pressed="${on}">${esc(sub === null ? t('ov.acCatAll') : state.gearCatName(sub) || `#${sub}`)}</button>`;
        }).join('') : '');
        setHtml(list, mode === 'target' ? targetListHtml(result.entries as TargetEntry[]) : startListHtml(result.entries as StartEntry[]));
        const total = mode === 'target'
            ? (result.entries as TargetEntry[]).reduce((sum, e) => sum + e.routes.length, 0) : result.entries.length;
        dlg.querySelector('.ac-dlg-n')!.textContent = mode === 'target'
            ? `${t('ov.acPickCount', { n: result.entries.length })}${t('ui.dotSep')}${t('ov.acPickRoutes', { n: total })}`
            : t('ov.acPickCount', { n: result.entries.length });
        // 零命中提示與「改搜全部」放在 listbox 外，以狀態文字告知結果數
        const elsewhere = result.counts.get('all') ?? 0;
        if (result.entries.length) setHtml(status, `<span class="ac-sr">${esc(t('ov.acResultCount', { n: result.entries.length }))}</span>`);
        else if (q.cat !== 'all' && elsewhere > 0) setHtml(status, `<p class="ac-dlg-zero">${esc(t('ov.acZeroHit'))} <button type="button" class="rs-mini ac-dlg-all">${esc(t('ov.acSearchAll', { n: elsewhere }))}</button></p>`);
        else setHtml(status, `<p class="ac-dlg-zero">${esc(t('ov.acNoResult'))}</p>`);
        const opts = options();
        const keep = !resetActive && active && opts.some(opt => opt.id === active);
        if (!keep) list.scrollTop = 0;
        setActive(keep ? active : opts[0]?.id ?? null, firstPaint || !keep);
        firstPaint = false;
    };

    const close = () => {
        if (dlg.open) dlg.close?.();
        dlg.removeAttribute('open');
        dlg.remove();
        o.onClose();
        o.trigger.focus?.({ preventScroll: true });
    };
    const pick = (id: string | null) => {
        const value = id ? optionValue.get(id) : undefined;
        if (!value) return;
        // 會改動目標星級的起點：先在對話框顯示調整後的星級，確認才套用；取消保留原試算
        const ask = value.kind === 'start' ? o.confirmStart?.(value.gear) ?? null : null;
        if (ask && value.kind === 'start') {
            setActive(id, false);
            setPending(value.gear, ask);
            confirmBox.querySelector<HTMLElement>('.ac-dlg-confirm-ok')!.focus({ preventScroll: true });
            return;
        }
        close();
        o.onPick(value);
    };
    const focusSearch = () => search.focus({ preventScroll: true });

    search.addEventListener('input', () => {
        q.query = search.value;
        if (!catTouched) q.cat = q.query.trim() ? 'all' : initialCat;
        paint(true);
    });
    search.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const opts = options();
            if (!opts.length) return;
            const index = opts.findIndex(opt => opt.id === active);
            const next = event.key === 'ArrowDown' ? Math.min(opts.length - 1, index + 1) : Math.max(0, index < 0 ? 0 : index - 1);
            setActive(opts[next].id);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            pick(active);
        }
    });
    dlg.addEventListener('click', event => {
        const target = event.target as HTMLElement;
        if (target.closest('.ac-dlg-close')) { close(); return; }
        if (target.closest('.ac-dlg-confirm-ok')) {
            const gear = pending;
            if (gear === null) return;
            close();
            o.onPick({ kind: 'start', gear });
            return;
        }
        if (target.closest('.ac-dlg-confirm-no')) { setPending(null); focusSearch(); return; }
        const qf = target.closest<HTMLButtonElement>('.ac-dlg-qf');
        if (qf) {
            if (qf.disabled) return;
            if (qf.classList.contains('ac-dlg-held')) heldOn = !heldOn;
            else pinsOn = !pinsOn;
            const on = qf.classList.contains('ac-dlg-held') ? heldOn : pinsOn;
            qf.classList.toggle('on', on);
            qf.setAttribute('aria-pressed', String(on));
            paint(true);
            focusSearch();
            return;
        }
        const cat = target.closest<HTMLButtonElement>('.ac-dlg-cat');
        if (cat) {
            if (cat.disabled) return;
            q.cat = cat.dataset.cat as PickerCat;
            q.sub = null;
            catTouched = true;
            paint(true);
            focusSearch();
            return;
        }
        const chip = target.closest<HTMLButtonElement>('.ac-dlg-chip');
        if (chip) {
            q.sub = chip.dataset.sub ? Number(chip.dataset.sub) : null;
            catTouched = true;
            paint(true);
            focusSearch();
            return;
        }
        if (target.closest('.ac-dlg-all')) {
            q.cat = 'all';
            q.sub = null;
            paint(true);
            focusSearch();
            return;
        }
        const head = target.closest<HTMLElement>('.ac-dlg-ghead');
        if (head) { pick(head.dataset.first ?? null); return; }
        const opt = target.closest<HTMLElement>('[role="option"]');
        if (opt) pick(opt.id);
    });
    // Esc：原生 cancel 事件；關閉後焦點回到觸發按鈕。
    // 等待確認時 Esc 先收起確認列，不關對話框
    dlg.addEventListener('cancel', event => {
        event.preventDefault();
        if (pending !== null) { setPending(null); focusSearch(); } else close();
    });

    paint(false);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    focusSearch();
    return dlg;
}
