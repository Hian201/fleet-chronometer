// 改修日程：把明石改修工廠的曜日表對上玩家持有的裝備與艦。
// 三塊：一週總表（列＝裝備、欄＝日～六；依大類／原始類別分段、支援釘選）、今日可用的改修秘書艦（以改修秘書艦反查）、自己的改修紀錄彙總。
// 查表與彙總全在 utils/akashi-schedule.ts（純函式）；本檔只負責 HTML 與事件。
//
// HTML 由下面匯出的純函式產生（只吃 GameState 與選項，不碰 DOM），離線預覽
// tools/preview/improve-plan.ts 與測試直接共用。
//
// 重繪（design-guidelines §4.2）：控制項（曜日／範圍／搜尋）只在進入分區時建一次，
// 之後只換大類圖示鈕、結果表與計數；改修秘書艦選單只在候選名單改變時才重建。先畫殼再讀 DB（§4.2.1）。
import type { OverviewSection, SectionContext } from './types';
import type { GameState } from '@/utils/state';
import { db } from '@/utils/db';
import { t } from '@/utils/ui-i18n';
import { AKASHI_SCHEDULE } from '@/utils/akashi-schedule-data';
import {
    akashiByHelper, akashiWeek, improveStats, jstWeekday, type ImproveStat,
} from '@/utils/akashi-schedule';
import {
    akashiCapHtml, akashiDataDate, akashiMaxedHtml, allHeldMaxedGears, currentHelperMasterId, groupHelpers,
    heldGearCounts, helperHoverName, ownedShipMasterIds,
} from '@/utils/akashi-owned';
import { compareGearBookOrder, groupByAkashiCategory } from '@/utils/akashi-categories';
import { IMPROVE_PINS_KEY, loadImprovePins, saveImprovePins, toggleImprovePin } from '@/utils/improve-pins';
import { formatDateTime } from '@/utils/date-format';
import { esc, gearIconHtml, pinIconHtml } from '../lib';
import { gearMatchesQuery } from '@/utils/name-search';
import { buildStypeLabels } from '@/utils/stype-label';
import { setHtml } from '@/utils/safe-html';

export type PlanScope = 'ready' | 'held' | 'all';

/** 試算捷徑：由工廠接手切到「改修試算」子頁（detail: { gear }）；沒人接手時才改 hash。 */
export const CALC_SHORTCUT_EVENT = 'kc-calc-shortcut';

/** 試算捷徑鈕的箭頭圖示（與釘選鈕同尺寸的剪影）。 */
const CALC_ICON = '<svg class="ip-calc-ico" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 4.2h5.1L4.3 2.4l.9-.9L8.7 5 5.2 8.5l-.9-.9 1.8-1.8H1z"/></svg>';

export interface PlanOptions {
    /** 0=週日…6=週六；'all' 不限曜日 */
    day: number | 'all';
    scope: PlanScope;
    /** 選中的裝備圖示 id（多選聯集；空陣列＝全部） */
    icons: number[];
    pinnedOnly: boolean;
    query: string;
    /** 改修秘書艦的 master id；null 取候選名單第一艘 */
    helper: number | null;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export const defaultOptions = (now: number): PlanOptions => ({
    day: jstWeekday(now), scope: 'ready', icons: [], pinnedOnly: false, query: '', helper: null,
});

export interface WeekRow { gearMst: number; held: number; week: ReturnType<typeof akashiWeek> }

/** 依 day / scope / query 篩出基準清單（尚未套用大類與釘選，供圖示篩選列計數與 weekRows 共用）。 */
function baseWeekRows(state: GameState, opts: Pick<PlanOptions, 'day' | 'scope' | 'query'>): WeekRow[] {
    const held = heldGearCounts(state);
    const owned = ownedShipMasterIds(state);
    const rows: WeekRow[] = [];
    for (const [gearMst] of AKASHI_SCHEDULE) {
        const count = held.get(gearMst) ?? 0;
        if (opts.scope !== 'all' && count <= 0) continue;
        // 繁中／日文／英文名稱都能搜（utils/name-search.ts）
        if (!gearMatchesQuery(gearMst, opts.query, state.gearNameJa(gearMst))) continue;
        const week = akashiWeek(gearMst, owned);
        if (opts.day !== 'all' && !week[opts.day].solo && !week[opts.day].helpers.length) continue;
        if (opts.scope === 'ready') {
            const canNow = opts.day === 'all'
                ? week.some(day => day.solo || day.helpers.some(helper => helper.owned))
                : week[opts.day].solo || week[opts.day].helpers.some(helper => helper.owned);
            if (!canNow) continue;
        }
        rows.push({ gearMst, held: count, week });
    }
    return rows.sort((a, b) =>
        Number(b.held > 0) - Number(a.held > 0)
        || compareGearBookOrder(a.gearMst, state.gearSortNo(a.gearMst), b.gearMst, state.gearSortNo(b.gearMst)));
}

/** 一週總表的列：套用範圍、曜日、搜尋、釘選與裝備圖示篩選（多選聯集）；持有在前，組內依圖鑑順（api_sortno）。 */
export function weekRows(state: GameState, opts: PlanOptions, pins: readonly number[] = []): WeekRow[] {
    const pinSet = new Set(pins);
    const iconSet = new Set(opts.icons);
    return baseWeekRows(state, opts).filter(row => {
        if (opts.pinnedOnly && !pinSet.has(row.gearMst)) return false;
        if (iconSet.size > 0 && !iconSet.has(state.gearIconId(row.gearMst))) return false;
        return true;
    });
}

/** 裝備圖示篩選架（7.4 建議版：📌 加實際裝備圖示多選，沿用 .eq-rail／.eq-icon 外觀；已選中的圖示就算 0 件也保留可取消）。 */
export function iconRailHtml(state: GameState, opts: PlanOptions, pins: readonly number[] = []): string {
    const base = baseWeekRows(state, opts);
    const pinSet = new Set(pins);
    const iconSet = new Set(opts.icons);
    const pinBase = iconSet.size > 0 ? base.filter(row => iconSet.has(state.gearIconId(row.gearMst))) : base;
    const pinCount = pinBase.filter(row => pinSet.has(row.gearMst)).length;

    const iconSource = opts.pinnedOnly ? base.filter(row => pinSet.has(row.gearMst)) : base;
    const byIcon = new Map<number, { count: number; minOrder: number; catCounts: Map<string, number> }>();
    const addMeta = (gearMst: number, countDelta: number) => {
        const icon = state.gearIconId(gearMst);
        if (icon <= 0) return;
        const sortNo = state.gearSortNo(gearMst);
        const order = sortNo > 0 ? sortNo : gearMst;
        const entry = byIcon.get(icon) ?? { count: 0, minOrder: order, catCounts: new Map() };
        entry.count += countDelta;
        if (order < entry.minOrder) entry.minOrder = order;
        const catName = state.gearCatName(state.gearCatId(gearMst));
        if (catName) entry.catCounts.set(catName, (entry.catCounts.get(catName) ?? 0) + 1);
        byIcon.set(icon, entry);
    };
    for (const row of iconSource) addMeta(row.gearMst, 1);
    if (iconSet.size > 0) {
        const missing = new Set([...iconSet].filter(icon => icon > 0 && !byIcon.has(icon)));
        if (missing.size > 0) {
            for (const [gearMst] of AKASHI_SCHEDULE) {
                if (missing.has(state.gearIconId(gearMst))) addMeta(gearMst, 0);
            }
        }
    }

    const iconOptions = [...byIcon.entries()]
        .map(([icon, info]) => {
            let bestLabel = '';
            let bestFreq = 0;
            for (const [label, freq] of info.catCounts) {
                if (freq > bestFreq) { bestFreq = freq; bestLabel = label; }
            }
            return { icon, count: info.count, minOrder: info.minOrder, label: bestLabel || `#${icon}` };
        })
        .sort((a, b) => a.minOrder - b.minOrder || a.icon - b.icon);

    const pinTitle = opts.pinnedOnly
        ? t('ov.ipPinBtnTipActive', { n: pinCount })
        : pinCount > 0 ? t('ov.ipPinBtnTip', { n: pinCount }) : t('ov.ipPinBtnEmpty');
    const pinBtn = `<button type="button" class="eq-icon${opts.pinnedOnly ? ' on' : ''}" data-ip-pinonly aria-pressed="${opts.pinnedOnly}"${!opts.pinnedOnly && pinCount === 0 ? ' disabled' : ''} title="${esc(pinTitle)}" aria-label="${esc(pinTitle)}">${pinIconHtml('ip-cat-pin')}<b>${pinCount}</b></button>`;

    const iconBtns = iconOptions.map(({ icon, count, label }) => {
        const on = iconSet.has(icon);
        const title = t('ov.ipIconTip', { label, n: count });
        return `<button type="button" class="eq-icon${on ? ' on' : ''}" data-ip-icon="${icon}" aria-pressed="${on}" title="${esc(title)}" aria-label="${esc(title)}">${gearIconHtml(icon)}<b>${count}</b></button>`;
    }).join('');
    const foot = opts.icons.length > 0
        ? `<div class="ip-rail-foot"><button type="button" class="rs-mini" data-ip-clear-icons>${esc(t('ov.ipClearIcons'))}</button></div>`
        : '';

    return `<div class="ip-rail-wrap"><div class="eq-rail" role="group" aria-label="${esc(t('ov.ipIconBarLabel'))}">${pinBtn}${iconBtns}</div>${foot}</div>`;
}

const gearCell = (state: GameState, gearMst: number, held: number, pinned: boolean | null = null, allMaxed = false, calc = false) => {
    const name = state.gearName(gearMst);
    const pinBtn = pinned === null
        ? ''
        : `<button type="button" class="ip-pin${pinned ? ' on' : ''}" data-pin="${gearMst}" aria-pressed="${pinned}" title="${esc(t(pinned ? 'ov.ipUnpin' : 'ov.ipPin'))}" aria-label="${esc(t(pinned ? 'ov.ipUnpin' : 'ov.ipPin'))}：${esc(name)}">${pinIconHtml('ip-pin-ico')}</button>`;
    const calcLabel = t('ov.acCalcBtn', { name });
    const calcBtn = calc
        ? `<button type="button" class="ip-pin ip-calc" data-calc="${gearMst}" title="${esc(calcLabel)}" aria-label="${esc(calcLabel)}">${CALC_ICON}</button>`
        : '';
    const badge = allMaxed
        ? akashiMaxedHtml(state, gearMst, 'ip-maxed-tag')
        : akashiCapHtml(state, gearMst, 'ip-cap');
    return `<span class="ip-gear" title="${esc(name)}">${pinBtn}${calcBtn}${gearIconHtml(state.gearIconId(gearMst), '')}<span class="ip-gear-name">${esc(name)}</span>${badge}${held > 0 ? `<span class="ip-held">×${held}</span>` : ''}</span>`;
};

function dayCell(state: GameState, day: WeekRow['week'][number], currentHelper: number | null = null): string {
    if (day.solo) return `<span class="ip-solo" role="img" title="${esc(t('ov.ipSoloTitle'))}" aria-label="${esc(t('ov.ipSoloTitle'))}">●</span>`;
    if (!day.helpers.length) return `<span class="ip-none" aria-hidden="true">–</span>`;
    // 同一艘艦的各改造形態併成一個名字；目前二番艦排最前，其餘持有者標 ✓，整格以持有與目前二番艦決定亮暗與底線。
    const groups = groupHelpers(day.helpers, currentHelper);
    const names = groups.map(group => {
        const name = helperHoverName(state, group.shown);
        return `${group.owned ? '✓' : ''}${group.current ? t('factory.todayCurHelperTag', { name }) : name}`;
    }).join(t('ui.listSep'));
    const title = t('ov.ipHelperCell', { names });
    const hasOwn = groups.some(group => group.owned);
    const hasCur = groups.some(group => group.current);
    return `<span class="ip-need${hasOwn ? ' own' : ''}${hasCur ? ' cur' : ''}" role="img" title="${esc(title)}" aria-label="${esc(title)}">○</span>`;
}

/** 一週總表本體（表格或一句空狀態）：依 9 大類分段，段內未滿持有在前→全滿持有→未持有，同層依圖鑑順。 */
export function weekBodyHtml(
    state: GameState,
    now: number,
    rows: readonly WeekRow[],
    opts: PlanOptions,
    pins: readonly number[] = [],
): string {
    if (!rows.length) {
        const noHeld = opts.scope !== 'all' && !opts.pinnedOnly && !opts.icons.length && !opts.query.trim() && heldGearCounts(state).size === 0;
        return `<div class="ov-empty">${esc(t(noHeld ? 'ov.ipNoHeld' : 'ov.ipEmptyWeek'))}</div>`;
    }
    const today = jstWeekday(now);
    const pinSet = new Set(pins);
    const currentHelper = currentHelperMasterId(state);
    const maxedSet = allHeldMaxedGears(state);
    const head = `<th class="ip-c-gear">${esc(t('ov.ipColGear'))}</th>${DAYS.map(day =>
        `<th class="ip-c-day${day === today ? ' ip-today' : ''}">${esc(t(`ov.ipDay${day}`))}</th>`).join('')}`;

    const tier = (row: WeekRow) => row.held <= 0 ? 2 : maxedSet.has(row.gearMst) ? 1 : 0;
    const sortSegment = (items: readonly WeekRow[]) => [...items].sort((a, b) =>
        tier(a) - tier(b)
        || compareGearBookOrder(a.gearMst, state.gearSortNo(a.gearMst), b.gearMst, state.gearSortNo(b.gearMst)));

    const bodies = groupByAkashiCategory(rows, row => state.gearCatId(row.gearMst)).map(({ category, items }) => {
        const sorted = sortSegment(items);
        const icon = category.icon ? gearIconHtml(category.icon) : '<span class="ip-grp-glyph" aria-hidden="true">⋯</span>';
        const bodyRows = sorted.map(row => {
            const allMaxed = row.held > 0 && maxedSet.has(row.gearMst);
            const rowCls = row.held <= 0 ? ' class="ip-off"' : allMaxed ? ' class="ip-maxed"' : '';
            return `<tr${rowCls}><td class="ip-c-gear">${gearCell(state, row.gearMst, row.held, pinSet.has(row.gearMst), allMaxed, true)}</td>${DAYS.map(day =>
                `<td class="ip-c-day${day === today ? ' ip-today' : ''}">${dayCell(state, row.week[day], day === today ? currentHelper : null)}</td>`).join('')}</tr>`;
        }).join('');
        return `<tbody><tr class="ip-grp-row"><th scope="rowgroup" colspan="8"><span class="ip-grp-head">${icon}<span>${esc(t(category.labelKey))}</span><b>${esc(t('ov.ipGroupCount', { n: sorted.length }))}</b></span></th></tr>${bodyRows}</tbody>`;
    }).join('');

    return `<div class="vl-table-wrap ip-table-wrap"><table class="vl-table ip-table"><thead><tr>${head}</tr></thead>${bodies}</table></div>`;
}

/** stypeId／stype／soku 供選單依艦種分組（標籤與消歧走 utils/stype-label.ts）。 */
export interface HelperCandidate { id: number; name: string; n: number; stypeId: number; stype: string; soku: number }

/** 候選艦（以形態計）的航速：取持有的該形態實例自己的 api_soku（取最高者，與實例順序無關）。master 沒有航速欄。 */
function ownedSoku(state: GameState, shipMasterId: number): number {
    let soku = 0;
    for (const ship of state.ships.values()) {
        if (Number(ship?.api_ship_id) === shipMasterId) soku = Math.max(soku, Number(ship.api_soku) || 0);
    }
    return soku;
}

/** 今天放改修秘書艦會多出可改修裝備的持有艦（以形態計）：多出件數多者在前。 */
export function helperCandidates(state: GameState, now: number): HelperCandidate[] {
    const weekday = jstWeekday(now);
    const held = heldGearCounts(state);
    return [...ownedShipMasterIds(state)]
        .map(id => ({
            id, name: state.shipName(id), n: akashiByHelper(weekday, held, id).length,
            stypeId: state.master.get(id)?.stype ?? 0, stype: state.shipStypeLabel(id), soku: ownedSoku(state, id),
        }))
        .filter(candidate => candidate.n > 0)
        .sort((a, b) => b.n - a.n || a.id - b.id);
}

/** 選中的候選：未明確指定時優先選目前第一艦隊二番艦，其次退回第一艘；指定者不在名單內（語言或裝備變動後）也同邏輯退回。 */
const pickedHelper = (candidates: readonly HelperCandidate[], helper: number | null, currentHelper: number | null = null) =>
    (helper !== null ? candidates.find(candidate => candidate.id === helper) : undefined)
    ?? (currentHelper !== null ? candidates.find(candidate => candidate.id === currentHelper) : undefined)
    ?? candidates[0]
    ?? null;

/** 候選依艦種分組（組序＝stype id，組內維持候選原有順序）；標籤以候選名單當 roster 消歧（同名艦種不重複）。 */
export function helperGroups(candidates: readonly HelperCandidate[]): { stypeId: number; label: string; items: HelperCandidate[] }[] {
    const labels = new Map<number, string>();
    buildStypeLabels(candidates.map(candidate => ({ stype: candidate.stype, stypeId: candidate.stypeId, soku: candidate.soku })), labels);
    const byStype = new Map<number, HelperCandidate[]>();
    for (const candidate of candidates) byStype.set(candidate.stypeId, [...(byStype.get(candidate.stypeId) ?? []), candidate]);
    return [...byStype.keys()].sort((a, b) => a - b).map(stypeId => ({ stypeId, label: labels.get(stypeId) ?? '', items: byStype.get(stypeId)! }));
}

/** 改修秘書艦選單（以 optgroup 依艦種分組；候選名單改變才重建）。沒有候選時是一句說明。 */
export function helperPickHtml(state: GameState, candidates: readonly HelperCandidate[], helper: number | null): string {
    if (!candidates.length) return `<div class="ov-empty">${esc(t(heldGearCounts(state).size === 0 ? 'ov.ipNoHeld' : 'ov.ipHelperNone'))}</div>`;
    const currentHelper = currentHelperMasterId(state);
    const picked = pickedHelper(candidates, helper, currentHelper);
    const option = (candidate: HelperCandidate) => {
        const key = candidate.id === currentHelper ? 'ov.ipHelperOptionCurrent' : 'ov.ipHelperOption';
        return `<option value="${candidate.id}"${candidate.id === picked?.id ? ' selected' : ''}>${esc(t(key, { name: candidate.name, n: candidate.n }))}</option>`;
    };
    return `<label class="rs-inline"><span>${esc(t('ov.ipHelperPick'))}</span><select class="rs-search ip-helper" aria-label="${esc(t('ov.ipHelperPick'))}">${helperGroups(candidates).map(group =>
        `<optgroup label="${esc(group.label)}">${group.items.map(option).join('')}</optgroup>`).join('')}</select></label>`;
}

/** 選中改修秘書艦今天多出的裝備清單（全滿星排尾並淡化）。 */
export function helperResultHtml(state: GameState, now: number, candidates: readonly HelperCandidate[], helper: number | null): string {
    const currentHelper = currentHelperMasterId(state);
    const picked = pickedHelper(candidates, helper, currentHelper);
    if (!picked) return '';
    const maxedSet = allHeldMaxedGears(state);
    const rows = akashiByHelper(jstWeekday(now), heldGearCounts(state), picked.id)
        .sort((a, b) =>
            Number(maxedSet.has(a.gearMst)) - Number(maxedSet.has(b.gearMst))
            || compareGearBookOrder(a.gearMst, state.gearSortNo(a.gearMst), b.gearMst, state.gearSortNo(b.gearMst)));
    if (!rows.length) return `<div class="ov-empty">${esc(t('ov.ipHelperNoEquip'))}</div>`;
    return `<div class="ip-helper-head dim">${esc(t('ov.ipHelperResult', { n: rows.length }))}</div><ul class="ip-helper-list">${rows.map(row => {
        const allMaxed = maxedSet.has(row.gearMst);
        return `<li${allMaxed ? ' class="ip-maxed"' : ''}>${gearCell(state, row.gearMst, row.held, null, allMaxed, true)}</li>`;
    }).join('')}</ul>`;
}

/** 自己的改修紀錄彙總；stats 為 null＝讀取中。 */
export function statsBodyHtml(state: GameState, stats: readonly ImproveStat[] | null): string {
    if (stats === null) return `<div class="ov-empty">${esc(t('ov.loading'))}</div>`;
    if (!stats.length) return `<div class="ov-empty">${esc(t('ov.ipStNone'))}</div>`;
    const heads = ['ov.ipColGear', 'ov.ipStColAttempts', 'factory.improveOk', 'ov.ipStColRate', 'ov.ipStColCertain', 'ov.ipStColLast'];
    return `<div class="vl-table-wrap ip-stats-wrap"><table class="vl-table ip-stats"><thead><tr>${heads.map((head, i) =>
        `<th${i && i < 5 ? ' class="ip-num"' : ''}${head === 'ov.ipStColCertain' ? ` title="${esc(t('factory.certain'))}"` : ''}>${esc(t(head))}</th>`).join('')}</tr></thead><tbody>${stats.map(stat =>
        `<tr><td>${gearCell(state, stat.gearMst, 0)}</td><td class="ip-num">${stat.attempts}</td><td class="ip-num">${stat.successes}</td><td class="ip-num">${Math.round(stat.successes / stat.attempts * 100)}%</td><td class="ip-num">${stat.certain}</td><td class="vl-c-time">${esc(formatDateTime(stat.lastTs, false))}</td></tr>`).join('')}</tbody></table></div>`;
}

const segHtml = (cls: string, buttons: { value: string; label: string; on: boolean }[]) =>
    `<div class="rs-seg ${cls}">${buttons.map(button =>
        `<button type="button" data-value="${esc(button.value)}" class="${button.on ? 'on' : ''}" aria-pressed="${button.on}">${esc(button.label)}</button>`).join('')}</div>`;

/** 整個分區的 HTML（含外殼與三塊內容）；遊戲資料未載入時只有一句說明。 */
export function improvePlanHtml(
    state: GameState,
    now: number,
    stats: readonly ImproveStat[] | null,
    opts: PlanOptions = defaultOptions(now),
    pins: readonly number[] = [],
): string {
    if (state.master.size === 0) return `<div class="ov-empty">${esc(t('ov.glNoMaster'))}</div>`;
    const rows = weekRows(state, opts, pins);
    const candidates = helperCandidates(state, now);
    return `<div class="ip">
        <p class="ov-note dim">${esc(t('ov.ipIntro'))}<br><span class="ip-date">${esc(t('ov.ipDataDate', { date: akashiDataDate() }))}</span></p>
        <div class="ip-cols"><div class="ip-main">
        <h3 class="ov-subhead">${esc(t('ov.ipWeekTitle'))}</h3>
        <div class="ov-toolbar ip-bar">
            ${segHtml('ip-day', [{ value: 'all', label: t('ov.ipAnyDay'), on: opts.day === 'all' },
        ...DAYS.map(day => ({ value: String(day), label: t(`ov.ipDay${day}`), on: opts.day === day }))])}
            ${segHtml('ip-scope', [
        { value: 'ready', label: t('ov.ipScopeReady'), on: opts.scope === 'ready' },
        { value: 'held', label: t('ov.ipScopeHeld'), on: opts.scope === 'held' },
        { value: 'all', label: t('ov.ipScopeAll'), on: opts.scope === 'all' },
    ])}
            <input class="rs-search ip-search" type="search" autocomplete="off" value="${esc(opts.query)}" placeholder="${esc(t('ov.ipSearch'))}" aria-label="${esc(t('ov.ipSearchLabel'))}" title="${esc(t('ov.ipSearchLabel'))}">
            <span class="ip-count dim">${esc(t('ov.ipCount', { n: rows.length }))}</span>
        </div>
        <div class="ip-rail-host">${iconRailHtml(state, opts, pins)}</div>
        <div class="ip-week-body">${weekBodyHtml(state, now, rows, opts, pins)}</div>
        <p class="ip-legend dim">${esc(t('ov.ipLegend'))}</p>
        </div><div class="ip-side">
        <h3 class="ov-subhead">${esc(t('ov.ipHelperTitle'))}</h3>
        <div class="ov-toolbar ip-helper-pick">${helperPickHtml(state, candidates, opts.helper)}</div>
        <div class="ip-helper-result">${helperResultHtml(state, now, candidates, opts.helper)}</div>
        <h3 class="ov-subhead">${esc(t('ov.ipStatsTitle'))}</h3>
        <div class="ip-stats-body">${statsBodyHtml(state, stats)}</div>
        </div></div>
    </div>`;
}

export const improvePlanSection: OverviewSection = {
    id: 'improve-plan', titleKey: 'ov.improvePlan',
    async render(el, ctx: SectionContext) {
        // 「今天」每次重繪都重取：分區開著跨過 JST 00:00 時，今天欄與今天可用的秘書艦跟著換日。
        let now = Date.now();
        const opts = defaultOptions(now);
        let pins = loadImprovePins();
        let stats: ImproveStat[] | null = null;
        // 先畫殼、綁事件，再讀 DB：讀取卡住或失敗只影響第三塊，前兩塊照常可用。
        setHtml(el, improvePlanHtml(ctx.state, now, null, opts, pins));
        if (!el.querySelector('.ip')) {
            // 遊戲資料還沒載入（冷啟動）：載入後整個分區重畫一次。
            ctx.onStateChange?.(() => { if (el.isConnected && ctx.state.master.size > 0) ctx.rerender(); });
            return;
        }
        const q = <T extends HTMLElement>(selector: string) => el.querySelector<T>(selector)!;
        // 用產生的字串比對（DOM 的 innerHTML 會把 selected 序列化成 selected=""，比對永遠不同）。
        let pickPainted = helperPickHtml(ctx.state, helperCandidates(ctx.state, now), opts.helper);

        // 實測 thead 高度與頂列高度，讓雙層 sticky 分段標題對齊表頭底緣，且表格填滿剩餘視窗（§4.7.1）。
        const syncTableMetrics = () => {
            const wrap = el.querySelector<HTMLElement>('.ip-table-wrap');
            if (!wrap) return;
            const thead = wrap.querySelector('thead');
            if (thead) {
                const headH = Math.ceil(thead.getBoundingClientRect().height);
                if (headH > 0) wrap.style.setProperty('--ip-head-h', `${headH}px`);
            }
            const scroller = el.closest<HTMLElement>('#content');
            const topAtZero = wrap.getBoundingClientRect().top + (scroller?.scrollTop ?? 0);
            if (topAtZero > 0) {
                wrap.style.setProperty('--ip-top-h', `${Math.ceil(topAtZero + 48.4)}px`);
            }
        };

        const drawWeek = (keepScroll = false) => {
            now = Date.now();
            const prevWrap = el.querySelector<HTMLElement>('.ip-table-wrap');
            const scrollTop = keepScroll ? (prevWrap?.scrollTop ?? 0) : 0;
            const rows = weekRows(ctx.state, opts, pins);
            setHtml(q('.ip-rail-host'), iconRailHtml(ctx.state, opts, pins));
            setHtml(q('.ip-week-body'), weekBodyHtml(ctx.state, now, rows, opts, pins));
            q('.ip-count').textContent = t('ov.ipCount', { n: rows.length });
            syncTableMetrics();
            if (scrollTop > 0) {
                const nextWrap = el.querySelector<HTMLElement>('.ip-table-wrap');
                if (nextWrap) nextWrap.scrollTop = scrollTop;
            }
        };
        // 選單本身就是使用者剛操作的控制項：選擇改變時只換結果，不重建選單（會丟掉焦點）。
        const drawHelper = (rebuildPick = true) => {
            now = Date.now();
            const candidates = helperCandidates(ctx.state, now);
            const pick = helperPickHtml(ctx.state, candidates, opts.helper);
            if (rebuildPick && pick !== pickPainted) setHtml(q('.ip-helper-pick'), pick);
            pickPainted = pick;
            setHtml(q('.ip-helper-result'), helperResultHtml(ctx.state, now, candidates, opts.helper));
        };
        const press = (group: string, value: string) => {
            for (const button of el.querySelectorAll<HTMLButtonElement>(`${group} button`)) {
                const on = button.dataset.value === value;
                button.classList.toggle('on', on);
                button.setAttribute('aria-pressed', String(on));
            }
        };

        syncTableMetrics();
        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() => {
                if (!el.isConnected) { observer.disconnect(); return; }
                syncTableMetrics();
            });
            observer.observe(q('.ip'));
        }

        el.addEventListener('click', event => {
            const calcBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('.ip-calc[data-calc]');
            if (calcBtn) {
                const gear = Number(calcBtn.dataset.calc);
                const handed = !calcBtn.dispatchEvent(new CustomEvent(CALC_SHORTCUT_EVENT, { bubbles: true, cancelable: true, detail: { gear } }));
                if (!handed) location.hash = `#/factory?sub=calc&gear=${gear}`;
                return;
            }
            const pinBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('.ip-pin[data-pin]');
            if (pinBtn) {
                const gearMst = Number(pinBtn.dataset.pin);
                pins = toggleImprovePin(pins, gearMst);
                saveImprovePins(pins);
                drawWeek(true);
                el.querySelector<HTMLButtonElement>(`.ip-pin[data-pin="${gearMst}"]`)?.focus({ preventScroll: true });
                return;
            }
            const pinOnlyBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-ip-pinonly]');
            if (pinOnlyBtn) {
                if (pinOnlyBtn.disabled) return;
                opts.pinnedOnly = !opts.pinnedOnly;
                drawWeek();
                el.querySelector<HTMLButtonElement>('[data-ip-pinonly]')?.focus({ preventScroll: true });
                return;
            }
            const iconBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-ip-icon]');
            if (iconBtn) {
                const icon = Number(iconBtn.dataset.ipIcon);
                opts.icons = opts.icons.includes(icon) ? opts.icons.filter(id => id !== icon) : [...opts.icons, icon];
                drawWeek();
                el.querySelector<HTMLButtonElement>(`[data-ip-icon="${icon}"]`)?.focus({ preventScroll: true });
                return;
            }
            if ((event.target as HTMLElement).closest('[data-ip-clear-icons]')) {
                opts.icons = [];
                drawWeek();
                el.querySelector<HTMLButtonElement>('[data-ip-pinonly]')?.focus({ preventScroll: true });
                return;
            }
            const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.ip-day button, .ip-scope button');
            if (!button) return;
            const value = button.dataset.value!;
            if (button.closest('.ip-day')) { opts.day = value === 'all' ? 'all' : Number(value); press('.ip-day', value); }
            else { opts.scope = value as PlanScope; press('.ip-scope', value); }
            drawWeek();
        });
        el.addEventListener('input', event => {
            if (!(event.target as HTMLElement).classList.contains('ip-search')) return;
            opts.query = (event.target as HTMLInputElement).value;
            drawWeek();
        });
        el.addEventListener('change', event => {
            if (!(event.target as HTMLElement).classList.contains('ip-helper')) return;
            opts.helper = Number((event.target as HTMLSelectElement).value);
            drawHelper(false);
        });
        const onStorage = (event: StorageEvent) => {
            if (!el.isConnected) { window.removeEventListener('storage', onStorage); return; }
            if (event.key !== IMPROVE_PINS_KEY) return;
            pins = loadImprovePins();
            drawWeek(true);
        };
        window.addEventListener('storage', onStorage);
        // 持有的裝備與艦隨封包更新：只補畫結果區，不動曜日／搜尋等控制項。
        ctx.onStateChange?.(() => { if (el.isConnected) { drawWeek(true); drawHelper(); } });
        try {
            stats = improveStats(await db.factory.where('kind').equals('improve').toArray());
        } catch (error) {
            setHtml(q('.ip-stats-body'), `<div class="ov-empty">${esc(t('ov.loadFailed', { msg: String((error as Error)?.message ?? error) }))}</div>`);
            return;
        }
        setHtml(q('.ip-stats-body'), statsBodyHtml(ctx.state, stats));
        syncTableMetrics();
    },
};
