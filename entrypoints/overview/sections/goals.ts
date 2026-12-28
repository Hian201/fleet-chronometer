// 目標規劃：玩家指定「某艘艦改到某個形態」，列出還缺的等級、經驗、各項消耗與資材湊齊日；
// 另可宣告「正在備蓄」（存到蓄積上限，可設期限），列出各資材哪天到上限、期限當天有多少。
// 計算全在 utils/remodel-goals.ts、utils/goal-arrival.ts 與 utils/stockpile.ts（純函式）；本檔只負責 HTML、事件與讀 DB。
//
// HTML 由下面幾個匯出的純函式產生（只吃 GameState 與目標陣列，不碰 DOM），
// 離線預覽 tools/preview/goals.ts 直接共用，避免預覽與正式分區各寫一套。
//
// 重繪（design-guidelines §4.2）：說明、<details> 與搜尋框只在進入分區時建一次；
// 之後的新增／移除／排序／搜尋／state 更新只換目標清單、合計與候選表格的內容，
// 才保得住展開狀態與輸入焦點。按鈕一律走事件委派。
import type { OverviewSection, SectionContext } from './types';
import type { GameState } from '@/utils/state';
import { shipMatchesQuery } from '@/utils/name-search';
import { buildStypeLabels } from '@/utils/stype-label';
import { t } from '@/utils/ui-i18n';
import { remodelCostName } from '@/utils/remodel-cost-label';
import {
    goalsFromRows, goalsToRows, planRemodelGoals, remodelStep, remodelStockOf, remodelTargets,
    type GoalCostLine, type GoalGearLine, type GoalGearTotalLine, type GoalPlan, type GoalShip, type GoalTotalLine, type RemodelCostKey, type RemodelGoal,
} from '@/utils/remodel-goals';
import { goalArrivals, observeFlow, FLOW_BLOCK_DAYS, FLOW_MAX_BLOCKS, type ArrivalLine, type GoalArrival, type ObservedFlow } from '@/utils/goal-arrival';
import { normalizeSamples } from '@/utils/resource-log';
import { DAY_MS, formatDate } from '@/utils/date-format';
import { db, type GoalRow, type ResourceRow } from '@/utils/db';
import { STOCKPILE_GOAL_KEY, isStockpileDate, stockpileFromRows, stockpileOutlook, stockpileToRow, type StockpileGoal, type StockpileLine } from '@/utils/stockpile';
import { clearHashParams, dateStart, esc, fmtNum, hashParams } from '../lib';
import { insertHtml, setHtml } from '@/utils/safe-html';

/** 消耗項的顯示名：委派共用函式，保留既有匯出名稱。 */
export const goalCostName = remodelCostName;

/** 到達日推算的輸入：觀測流量（不足一週為 null）與推算的起點時刻。 */
export interface GoalEta { flow: ObservedFlow | null; now: number }

export function goalPlans(state: GameState, goals: readonly RemodelGoal[], eta: GoalEta) {
    const ships = new Map<number, GoalShip>(state.ownedShips()
        .map(ship => [ship.id, { id: ship.id, masterId: ship.masterId, lv: ship.lv, exp: ship.exp }]));
    const stock = remodelStockOf(state);
    const { plans, totals, gearTotals } = planRemodelGoals(state, goals, ships, stock, (gearMst, minStar) => state.slotItemCount(gearMst, minStar),
        (gearMst, minStar) => state.slotItemCount(gearMst, minStar, true));
    return { plans, totals, gearTotals, arrivals: goalArrivals(plans, stock, eta.flow) };
}

/**
 * 讀出推算流量所需的資源取樣與改造紀錄：只取最後一筆往回 FLOW_MAX_BLOCKS 週，
 * 再加上邊界之前的最後一筆（取樣有空檔時第一週的起點落在那裡）。
 */
export async function loadGoalFlow(state: GameState): Promise<ObservedFlow | null> {
    const last = await db.resources.orderBy('ts').last();
    if (!last) return null;
    const from = last.ts - FLOW_MAX_BLOCKS * FLOW_BLOCK_DAYS * DAY_MS;
    const [inside, before] = await Promise.all([
        db.resources.where('ts').aboveOrEqual(from).toArray(),
        db.resources.where('ts').below(from).last(),
    ]);
    const samples = normalizeSamples([...(before ? [before] : []), ...inside] as ResourceRow[]);
    const uses = await db.materialUse.where('ts').aboveOrEqual(samples[0]?.ts ?? from).toArray();
    return observeFlow(samples, uses, state);
}

const unknownHtml = () => `<span class="gl-unknown">${esc(t('ov.glUnknown'))}</span>`;
const numOrUnknown = (n: number | null) => (n === null ? unknownHtml() : esc(fmtNum(n)));
const shortHtml = (short: number | null) => short === null ? unknownHtml()
    : short > 0 ? `<span class="gl-short">${esc(fmtNum(short))}</span>`
        : `<span class="gl-enough" title="${esc(t('ov.glEnough'))}" aria-label="${esc(t('ov.glEnough'))}">✓</span>`;

function itemCell(state: GameState, line: { key: RemodelCostKey; estimated: boolean }) {
    const est = line.estimated
        ? ` <span class="gl-est" title="${esc(t('ov.glEstTitle'))}">${esc(t('ov.glEst'))}</span>` : '';
    return `<td>${esc(goalCostName(state, line.key))}${est}</td>`;
}

const gearStarText = (minStar: number) => (minStar >= 10 ? ' ★max' : minStar > 0 ? ` ★+${minStar}` : '');

function gearItemCell(state: GameState, line: { gearMst: number; minStar: number; estimated: boolean }) {
    const est = line.estimated
        ? ` <span class="gl-est" title="${esc(t('ov.glEstTitle'))}">${esc(t('ov.glEst'))}</span>` : '';
    return `<td>${esc(state.gearName(line.gearMst))}${gearStarText(line.minStar)}${est}</td>`;
}

function costTableHtml(state: GameState, heads: string[], rows: string[]) {
    return `<div class="vl-table-wrap gl-table-wrap"><table class="vl-table gl-table"><thead><tr>${heads.map((head, i) =>
        `<th${i ? ' class="gl-num"' : ''}>${esc(t(head))}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

const days = (n: number) => Math.ceil(n);

/** 天數區間的文字：最慢一週沒有淨增加（latest 為 null）時只寫下界；天數加千分位，同表內其他數字。 */
function daysRangeText(earliest: number, latest: number | null): string {
    const a = days(earliest);
    if (latest === null) return t('ov.glDaysMin', { n: fmtNum(a) });
    const b = days(latest);
    return a === b ? t('ov.glDays', { n: fmtNum(a) }) : t('ov.glDaysRange', { a: fmtNum(a), b: fmtNum(b) });
}

const ETA_REASON: Record<Exclude<ArrivalLine['status'], 'met' | 'range'>, [string, string, string]> = {
    untracked: ['gl-unknown', 'ov.glUnknown', 'ov.glUntrackedTitle'],
    'no-data': ['gl-unknown', 'ov.glUnknown', 'ov.glNoDataTitle'],
    stalled: ['gl-stalled', 'ov.glStalled', 'ov.glStalledTitle'],
    'over-cap': ['gl-stalled', 'ov.glOverCap', 'ov.glOverCapTitle'],
};

/** 消耗表「預計天數」欄：足夠的項目留白，其餘照狀態給天數或原因（原因放 title）。 */
function etaCellHtml(line: ArrivalLine | undefined): string {
    if (!line || line.status === 'met') return '';
    const titled = (cls: string, text: string, title: string) =>
        `<span class="${cls}" title="${esc(t(title))}">${esc(t(text))}</span>`;
    if (line.status !== 'range') {
        const [cls, text, title] = ETA_REASON[line.status];
        return titled(cls, text, title);
    }
    return esc(daysRangeText(line.earliest, line.latest));
}

const lineRow = (state: GameState, line: GoalCostLine, withEta: boolean, eta: ArrivalLine | undefined) =>
    `<tr>${itemCell(state, line)}<td class="gl-num">${esc(fmtNum(line.need))}</td><td class="gl-num">${numOrUnknown(line.available)}</td><td class="gl-num">${shortHtml(line.short)}</td>${withEta ? `<td class="gl-num gl-eta-cell">${etaCellHtml(eta)}</td>` : ''}</tr>`;

// 數量夠但含鎖定裝備：缺口欄改放「需解鎖」，遊戲要先解鎖才能改造。
const gearShortHtml = (line: { short: number | null; inUse?: true }) => line.inUse
    ? `<span class="gl-lock" title="${esc(t('ov.glLockedTitle'))}">${esc(t('ov.glLocked'))}</span>` : shortHtml(line.short);

const gearRow = (state: GameState, line: GoalGearLine, withEta: boolean) =>
    `<tr>${gearItemCell(state, line)}<td class="gl-num">${esc(fmtNum(line.need))}</td><td class="gl-num">${numOrUnknown(line.available)}</td><td class="gl-num">${gearShortHtml(line)}</td>${withEta ? `<td class="gl-num gl-eta-cell">${line.short === 0 ? '' : `<span class="gl-unknown" title="${esc(t('ov.glUntrackedTitle'))}">${esc(t('ov.glUnknown'))}</span>`}</td>` : ''}</tr>`;

/**
 * 卡片上的資材湊齊日：所有缺口都推得出區間才寫「預計 A–B」；有不可考的項目或上界看不到時
 * 只寫「最快」，因為真正的日期只會更晚。等級不在內（沒有經驗的歷史序列）。
 */
function etaSummaryHtml(arrival: GoalArrival | null, eta: GoalEta, hasGearShort = false): string {
    if (!arrival || arrival.lines.every(line => line.status === 'met')) {
        return hasGearShort ? `<div class="gl-eta">${esc(t('ov.glEtaUnknown'))}</div>` : '';
    }
    // 只缺道具類（untracked）時與觀測長短無關，照下面寫不可考。
    if (!eta.flow && arrival.lines.some(line => line.status === 'no-data')) return `<div class="gl-eta">${esc(t('ov.glEtaNoFlow'))}</div>`;
    const title = eta.flow ? ` title="${esc(t('ov.glEtaTitle', { weeks: eta.flow.weeks }))}"` : '';
    // 用日曆日相加，日光節約時間切換日不會差一天；遠到超出 Date 範圍時為 null。
    const at = (n: number) => {
        const date = new Date(eta.now);
        date.setDate(date.getDate() + days(n));
        return Number.isNaN(date.getTime()) ? null : formatDate(date.getTime());
    };
    const from = arrival.earliest === null ? null : at(arrival.earliest);
    const to = arrival.latest === null ? null : at(arrival.latest);
    let text: string;
    // 有任一項照目前步調湊不齊（或超過上限），其他項目再快也沒有日期可言；遠到算不出日期的同樣看待。
    if (arrival.lines.some(line => line.status === 'stalled' || line.status === 'over-cap')) text = t('ov.glEtaStalled');
    else if (arrival.earliest === null) text = t('ov.glEtaUnknown');
    else if (from === null) text = t('ov.glEtaStalled');
    else if (to === null || arrival.blocked.length) text = t('ov.glEtaMin', { date: from });
    else text = from === to ? t('ov.glEtaOne', { date: from }) : t('ov.glEta', { from, to });
    return `<div class="gl-eta"${title}>${esc(text)}</div>`;
}

const totalRow = (state: GameState, line: GoalTotalLine) =>
    `<tr>${itemCell(state, line)}<td class="gl-num">${esc(fmtNum(line.need))}</td><td class="gl-num">${numOrUnknown(line.stock)}</td><td class="gl-num">${shortHtml(line.short)}</td></tr>`;

const gearTotalRow = (state: GameState, line: GoalGearTotalLine) =>
    `<tr>${gearItemCell(state, line)}<td class="gl-num">${esc(fmtNum(line.need))}</td><td class="gl-num">${numOrUnknown(line.stock)}</td><td class="gl-num">${gearShortHtml(line)}</td></tr>`;

const isReady = (plan: GoalPlan) =>
    plan.status === 'active' && plan.level?.gap === 0
    && plan.lines.every(line => line.short === 0)
    && plan.gears.every(line => line.short === 0);

function moveButtons(shipId: number, index: number, count: number) {
    const button = (act: string, glyph: string, key: string, disabled = false) =>
        `<button type="button" class="ov-btn gl-act" data-act="${act}" data-ship="${shipId}" title="${esc(t(key))}" aria-label="${esc(t(key))}"${disabled ? ' disabled' : ''}>${glyph}</button>`;
    return `<span class="gl-acts">${button('up', '↑', 'ov.glUp', index === 0)}${button('down', '↓', 'ov.glDown', index === count - 1)}${button('remove', '✕', 'ov.glRemove')}</span>`;
}

const REASON_KEY: Record<Exclude<GoalPlan['status'], 'active'>, string> = {
    done: 'ov.glDone', 'ship-missing': 'ov.glShipMissing', 'no-path': 'ov.glNoPath',
};

function cardHtml(state: GameState, plan: GoalPlan, arrival: GoalArrival | null, eta: GoalEta, index: number, count: number) {
    const ready = isReady(plan);
    const who = plan.ship
        ? `<span class="gl-name">${esc(state.shipName(plan.ship.masterId))}</span><span class="gl-lv">Lv${plan.ship.lv}</span><span class="gl-arrow" aria-hidden="true">→</span>`
        : '';
    const head = `<div class="gl-head"><span class="gl-no">${index + 1}</span>${who}<span class="gl-target">${esc(state.shipName(plan.goal.targetMst))}</span>${ready ? `<span class="gl-ready">${esc(t('ov.glReady'))}</span>` : ''}<span class="grow"></span>${moveButtons(plan.goal.shipId, index, count)}</div>`;
    if (plan.status !== 'active' || !plan.level) {
        return `<article class="gl-card gl-idle" data-ship="${plan.goal.shipId}">${head}<p class="gl-reason">${esc(t(REASON_KEY[plan.status as keyof typeof REASON_KEY]))}</p></article>`;
    }
    const path = plan.steps.length > 1
        ? `<div class="gl-path">${[plan.steps[0].from, ...plan.steps.map(step => step.to)].map(id => esc(state.shipName(id))).join(' → ')}</div>` : '';
    const { level } = plan;
    const levelText = level.gap > 0
        ? `<span class="gl-gap">${esc(t('ov.glLevelGap', { n: level.gap }))}</span><span class="dim">${level.expGap === null
            ? esc(t('ov.glExpUnknown')) : esc(t('ov.glExpGap', { exp: fmtNum(level.expGap) }))}</span>`
        : `<span class="dim">${esc(t('ov.glLevelMet'))}</span>`;
    const levelRow = `<div class="gl-level"><span>${esc(t('ov.glLevel', { have: level.have, need: level.need }))}</span>${levelText}</div>`;
    // 每一項都夠時不需要「預計天數」欄，整欄省略。
    const hasGearShort = plan.gears.some(line => line.short !== 0);
    const etaLines = plan.lines.some(line => line.short !== 0) || hasGearShort
        ? new Map(arrival?.lines.map(line => [line.key, line])) : null;
    const rows = [
        ...plan.lines.map(line => lineRow(state, line, etaLines !== null, etaLines?.get(line.key))),
        ...plan.gears.map(line => gearRow(state, line, etaLines !== null)),
    ];
    const table = rows.length
        ? costTableHtml(state, ['ov.glColItem', 'ov.glColNeed', 'ov.glColAvail', 'ov.glColShort', ...(etaLines ? ['ov.glColEta'] : [])], rows) : '';
    return `<article class="gl-card${ready ? ' gl-card-ready' : ''}" data-ship="${plan.goal.shipId}">${head}${path}${levelRow}${etaSummaryHtml(arrival, eta, hasGearShort)}${table}</article>`;
}

/** 改造目標清單（卡片）；改造與備蓄都沒有時是一句提示。 */
export function goalListHtml(state: GameState, plans: readonly GoalPlan[], arrivals: readonly (GoalArrival | null)[], eta: GoalEta, hasStockpile = false): string {
    if (!plans.length) return hasStockpile ? '' : `<div class="ov-empty">${esc(t('ov.glEmpty'))}</div>`;
    return plans.map((plan, index) => cardHtml(state, plan, arrivals[index] ?? null, eta, index, plans.length)).join('');
}

/** 合計：進行中的目標兩個以上才有意義，否則回空字串。 */
export function goalTotalsHtml(state: GameState, plans: readonly GoalPlan[], totals: readonly GoalTotalLine[], gearTotals: readonly GoalGearTotalLine[] = []): string {
    if (plans.filter(plan => plan.status === 'active').length < 2 || (!totals.length && !gearTotals.length)) return '';
    const rows = [
        ...totals.map(line => totalRow(state, line)),
        ...gearTotals.map(line => gearTotalRow(state, line)),
    ];
    return `<h3 class="ov-subhead">${esc(t('ov.glTotals'))}</h3>${costTableHtml(state,
        ['ov.glColItem', 'ov.glColNeedTotal', 'ov.glColStock', 'ov.glColShort'], rows)}`;
}

// ── 備蓄 ─────────────────────────────────────────────────────────────

/** 期限距今的天數（期限日 0 時起算）；沒有期限或日期無效為 null。 */
function daysToDeadline(stockpile: StockpileGoal, now: number): number | null {
    const at = stockpile.until ? dateStart(stockpile.until) : null;
    return at === null ? null : (at - now) / DAY_MS;
}

function toCapCellHtml(line: StockpileLine): string {
    const { toCap } = line;
    let html: string;
    if (toCap.status === 'range') html = esc(daysRangeText(toCap.earliest, toCap.latest));
    else if (toCap.status === 'full') html = esc(t('ov.gsFull'));
    else if (toCap.status === 'unknown') html = `<span class="gl-unknown" title="${esc(t('ov.glNoDataTitle'))}">${esc(t('ov.glUnknown'))}</span>`;
    else html = `<span class="gl-stalled" title="${esc(t('ov.gsStalledTitle'))}">${esc(t('ov.gsStalled'))}</span>`;
    // 期限前就會滿：之後流進來的收入會浪費。持有量到上限是合法狀態，只加粗不用警示色（同資源紀錄的溢出提醒）。
    return line.fillsBeforeDeadline ? `<span class="gl-fills" title="${esc(t('ov.gsFillsTitle'))}">${html}</span>` : html;
}

function atDeadlineHtml(line: StockpileLine): string {
    const at = line.atDeadline;
    if (!at) return unknownHtml();
    const low = Math.floor(at.low), high = Math.floor(at.high);
    return esc(low === high ? fmtNum(low) : `${fmtNum(low)}–${fmtNum(high)}`);
}

/** 備蓄各資材的推算：改造目標的需求視為已花掉，再依觀測流量推到上限。遠征組合建議（exped-log）共用。 */
export function stockpileLinesOf(state: GameState, goals: readonly RemodelGoal[], stockpile: StockpileGoal, eta: GoalEta): StockpileLine[] {
    const { totals } = goalPlans(state, goals, eta);
    const reserved = Object.fromEntries(totals.map(line => [line.key, line.need]));
    return stockpileOutlook(remodelStockOf(state), reserved, eta.flow, daysToDeadline(stockpile, eta.now));
}

/**
 * 備蓄卡片的內容（說明與表格）。卡片外殼（期限輸入、移除鈕）只在出現時建一次，重繪只換這裡，
 * 期限輸入框才不會被打斷（design-guidelines §4.2）。
 */
export function stockpileBodyHtml(state: GameState, goals: readonly RemodelGoal[], stockpile: StockpileGoal, eta: GoalEta): string {
    const deadline = daysToDeadline(stockpile, eta.now);
    const lines = stockpileLinesOf(state, goals, stockpile, eta);
    const ahead = deadline !== null && deadline > 0;
    const withReserved = lines.some(line => line.reserved > 0);
    const notes: string[] = [];
    if (!eta.flow) notes.push(esc(t('ov.gsNoFlow')));
    if (deadline !== null && !ahead) notes.push(esc(t('ov.gsPast')));
    const filling = lines.filter(line => line.fillsBeforeDeadline);
    // 連到遠征紀錄的組合建議（換哪條遠征由那裡回答，目標規劃不列遠征）。
    if (filling.length) notes.push(`<b>${esc(t('ov.gsFills', { items: filling.map(line => goalCostName(state, line.key)).join(t('ov.gsSep')) }))}</b> <a class="rs-goal" href="#/exped-log?sub=plan">${esc(t('ov.gsFillsLink'))}</a>`);
    const heads = ['ov.glColItem', 'ov.glColStock', ...(withReserved ? ['ov.gsColReserved'] : []), 'ov.gsColToCap', ...(ahead ? ['ov.gsColAtDeadline'] : [])];
    const rows = lines.map(line => `<tr><td>${esc(goalCostName(state, line.key))}</td><td class="gl-num">${numOrUnknown(line.have)}</td>${withReserved
        ? `<td class="gl-num">${line.reserved > 0 ? esc(fmtNum(line.reserved)) : ''}</td>` : ''}<td class="gl-num gl-eta-cell">${toCapCellHtml(line)}</td>${ahead
        ? `<td class="gl-num">${atDeadlineHtml(line)}</td>` : ''}</tr>`);
    const basis = eta.flow ? t('ov.gsBasis', { weeks: eta.flow.weeks }) : t('ov.gsBasisNoFlow');
    return `${notes.map(note => `<div class="gl-eta">${note}</div>`).join('')}${costTableHtml(state, heads, rows)}<p class="gl-reason">${esc(basis)}</p>`;
}

function stockpileCardHtml(state: GameState, goals: readonly RemodelGoal[], stockpile: StockpileGoal, eta: GoalEta): string {
    const remove = `<button type="button" class="ov-btn gl-act" data-act="stock-remove" title="${esc(t('ov.glRemove'))}" aria-label="${esc(t('ov.glRemove'))}">✕</button>`;
    const until = `<label class="gl-until">${esc(t('ov.gsUntil'))}<input type="date" class="rs-search gl-until-input" max="9999-12-31" value="${esc(stockpile.until ?? '')}" aria-label="${esc(t('ov.gsUntil'))}"></label>`;
    return `<article class="gl-card gl-stock-card"><div class="gl-head"><span class="gl-no"></span><span class="gl-kind">${esc(t('ov.gsKind'))}</span><span class="gl-target">${esc(t('ov.gsTarget'))}</span>${until}<span class="grow"></span><span class="gl-acts">${remove}</span></div><div class="gl-stock-body">${stockpileBodyHtml(state, goals, stockpile, eta)}</div></article>`;
}

function candidateShips(state: GameState, goals: readonly RemodelGoal[]) {
    const taken = new Set(goals.map(goal => goal.shipId));
    return state.ownedShips().flatMap(ship => {
        if (taken.has(ship.id)) return [];
        const targets = remodelTargets(state, ship.masterId);
        const next = remodelStep(state, ship.masterId);
        return targets.length && next ? [{ ship, targets, next: next.level, gap: Math.max(0, next.level - ship.lv) }] : [];
    });
}

/** 候選艦可用的艦種清單（同名艦種依 utils/stype-label.ts 消歧）。 */
export function goalCandidateStypes(state: GameState, goals: readonly RemodelGoal[]): { id: number; label: string }[] {
    const labels = new Map<number, string>();
    buildStypeLabels(candidateShips(state, goals).map(({ ship }) => ({
        stype: ship.stype, stypeId: ship.stypeId, soku: ship.soku,
    })), labels);
    return [...labels.entries()].sort((a, b) => a[0] - b[0]).map(([id, label]) => ({ id, label }));
}

function stypeOptionsHtml(state: GameState, goals: readonly RemodelGoal[], stypeId: number): string {
    const items = goalCandidateStypes(state, goals);
    return `<option value="0"${stypeId === 0 ? ' selected' : ''}>${esc(t('ov.glStypeAll'))}</option>${items.map(item =>
        `<option value="${item.id}"${item.id === stypeId ? ' selected' : ''}>${esc(item.label)}</option>`).join('')}`;
}

/** 新增目標的候選表格：還能改造、尚未設目標的艦，依「離下一段改造多近」排序。 */
export function goalCandidatesHtml(state: GameState, goals: readonly RemodelGoal[], query: string, stypeId = 0): string {
    const rows = candidateShips(state, goals).flatMap(entry => {
        if (stypeId !== 0 && entry.ship.stypeId !== stypeId) return [];
        const name = state.shipName(entry.ship.masterId);
        return shipMatchesQuery(entry.ship.masterId, query, name) ? [{ ...entry, name }] : [];
    }).sort((a, b) => a.gap - b.gap || b.ship.lv - a.ship.lv || a.ship.id - b.ship.id);
    if (!rows.length) return `<div class="ov-empty">${esc(t(query.trim() || stypeId !== 0 ? 'ov.glNoMatch' : 'ov.glNoCandidates'))}</div>`;
    const heads = ['ov.glColShip', 'ov.glColLv', 'ov.glColNext', 'ov.glColTarget', ''];
    return `<div class="vl-table-wrap gl-table-wrap gl-cand-wrap"><table class="vl-table gl-table"><thead><tr>${heads.map((head, i) =>
        `<th${i === 1 || i === 2 ? ' class="gl-num"' : ''}>${head ? esc(t(head)) : ''}</th>`).join('')}</tr></thead><tbody>${rows.map(row =>
        `<tr data-ship="${row.ship.id}"><td>${esc(row.name)}</td><td class="gl-num">${row.ship.lv}</td><td class="gl-num">Lv${row.next}${row.gap === 0
            ? ` <span class="gl-reached">${esc(t('ov.glReached'))}</span>` : ''}</td><td><select class="rs-search gl-pick" aria-label="${esc(t('ov.glColTarget'))}">${row.targets.map(id =>
            `<option value="${id}">${esc(state.shipName(id))}</option>`).join('')}</select></td><td><button type="button" class="ov-btn gl-act" data-act="add" data-ship="${row.ship.id}">${esc(t('ov.glAddBtn'))}</button></td></tr>`).join('')}</tbody></table></div>`;
}

/** 整個分區的 HTML（含外殼與四塊內容）；遊戲資料未載入時只有一句說明。 */
export function goalsHtml(state: GameState, goals: readonly RemodelGoal[], stockpile: StockpileGoal | null, query: string, eta: GoalEta, stypeId = 0): string {
    if (state.master.size === 0) return `<div class="ov-empty">${esc(t('ov.glNoMaster'))}</div>`;
    const { plans, totals, gearTotals, arrivals } = goalPlans(state, goals, eta);
    return `<div class="gl">
        <p class="ov-note dim">${esc(t('ov.glIntro'))}</p>
        <div class="gl-stock">${stockpile ? stockpileCardHtml(state, goals, stockpile, eta) : ''}</div>
        <div class="gl-list">${goalListHtml(state, plans, arrivals, eta, stockpile !== null)}</div>
        <div class="gl-totals">${goalTotalsHtml(state, plans, totals, gearTotals)}</div>
        <details class="gl-add"${goals.length || stockpile ? '' : ' open'}><summary>${esc(t('ov.glAdd'))}</summary>
            <div class="ov-toolbar gl-add-bar gl-stock-add"${stockpile ? ' hidden' : ''}><span class="gl-add-label">${esc(t('ov.gsKind'))}</span><span class="dim">${esc(t('ov.gsTarget'))}</span><label class="gl-until">${esc(t('ov.gsUntilOptional'))}<input type="date" class="rs-search gl-new-until" max="9999-12-31" aria-label="${esc(t('ov.gsUntilOptional'))}"></label><button type="button" class="ov-btn gl-act" data-act="stock-add">${esc(t('ov.glAddBtn'))}</button></div>
            <div class="ov-toolbar gl-add-bar"><span class="gl-add-label">${esc(t('ov.glRemodelAdd'))}</span><input class="rs-search gl-search" type="search" autocomplete="off" value="${esc(query)}" placeholder="${esc(t('ov.glSearch'))}" aria-label="${esc(t('ov.glSearch'))}"><select class="rs-search gl-stype" aria-label="${esc(t('ov.glStypeFilter'))}">${stypeOptionsHtml(state, goals, stypeId)}</select></div>
            <div class="gl-cands">${goalCandidatesHtml(state, goals, query, stypeId)}</div>
        </details>
    </div>`;
}

// 日期輸入框 max 擋不住鍵盤打出的五、六位數年份；無效日期當沒設期限，不寫進 DB（備份還原會拒收）。
const untilOf = (value: string | undefined) => (isStockpileDate(value) ? value : null);

// 備蓄只有一列，直接 put／delete，不碰改造目標的列。
async function saveStockpile(stockpile: StockpileGoal | null): Promise<void> {
    if (stockpile) await db.goals.put(stockpileToRow(stockpile));
    else await db.goals.delete(STOCKPILE_GOAL_KEY);
}

// 整份目標在同一個 transaction 內換掉：順序存在每一列的 order，逐列 put 中途失敗會留下
// 半套順序。只動 remodel: 前綴的列，日後其他種類的目標不受影響。
async function saveGoals(goals: readonly RemodelGoal[]): Promise<void> {
    await db.transaction('rw', db.goals, async () => {
        await db.goals.where(':id').startsWith('remodel:').delete();
        await db.goals.bulkPut(goalsToRows(goals));
    });
}

export const goalsSection: OverviewSection = {
    id: 'goals', titleKey: 'ov.goals',
    async render(el, ctx: SectionContext) {
        // 先畫殼、綁事件，再讀 DB（design-guidelines §4.2.1）：讀取卡住或失敗都不留白。
        setHtml(el, `<div class="ov-empty">${esc(t('ov.loading'))}</div>`);
        let goals: RemodelGoal[] = [];
        let stockpile: StockpileGoal | null = null;
        let flow: ObservedFlow | null = null;
        let rows: GoalRow[] = [];
        let loaded = false;
        // 推算起點用每次重繪的當下：持有量是即時的，流量則是進入分區時讀的那份。
        const eta = (): GoalEta => ({ flow, now: Date.now() });
        const search = () => el.querySelector<HTMLInputElement>('.gl-search')?.value ?? '';
        const stype = () => Number(el.querySelector<HTMLSelectElement>('.gl-stype')?.value) || 0;
        // 外殼不存在（剛讀完 DB，或先前遊戲資料未載入）時整個重建；否則只換三塊內容。
        // 備蓄卡片：出現／消失時整張重建，其餘只換內容，期限輸入框才不會被打斷。
        const drawStock = (now: GoalEta) => {
            const box = el.querySelector<HTMLElement>('.gl-stock')!;
            el.querySelector<HTMLElement>('.gl-stock-add')!.hidden = stockpile !== null;
            if (!stockpile) { setHtml(box, ''); return; }
            const body = box.querySelector('.gl-stock-body');
            if (!body) setHtml(box, stockpileCardHtml(ctx.state, goals, stockpile, now));
            else setHtml(body, stockpileBodyHtml(ctx.state, goals, stockpile, now));
        };
        // 候選表格內容沒變就不換（背景每筆封包都會重繪），玩家挑好還沒按「加入」的目標形態與焦點才不會被洗掉；
        // 內容變了時把各列已挑的形態帶回去。
        const drawCands = () => {
            const stypeSelect = el.querySelector<HTMLSelectElement>('.gl-stype');
            let stypeId = Number(stypeSelect?.value) || 0;
            if (stypeSelect) {
                const optionsHtml = stypeOptionsHtml(ctx.state, goals, stypeId);
                if (stypeSelect.dataset.painted !== optionsHtml) {
                    setHtml(stypeSelect, optionsHtml);
                    stypeSelect.dataset.painted = optionsHtml;
                    if (![...stypeSelect.options].some(option => option.value === String(stypeId))) stypeId = 0;
                    stypeSelect.value = String(stypeId);
                }
            }
            const box = el.querySelector<HTMLElement>('.gl-cands')!;
            const html = goalCandidatesHtml(ctx.state, goals, search(), stypeId);
            if (box.dataset.painted === html) return;
            const picked = new Map([...box.querySelectorAll<HTMLSelectElement>('tr[data-ship] .gl-pick')]
                .map(select => [select.closest('tr')!.dataset.ship, select.value]));
            setHtml(box, html);
            box.dataset.painted = html;
            for (const select of box.querySelectorAll<HTMLSelectElement>('tr[data-ship] .gl-pick')) {
                const value = picked.get(select.closest('tr')!.dataset.ship);
                if (value && [...select.options].some(option => option.value === value)) select.value = value;
            }
        };
        // 艦娘全覽的深連結要等遊戲資料載入、候選表格畫出來才找得到目標列，在那之前不消耗參數。
        let focusPending = true;
        const draw = () => {
            if (!loaded) return;
            if (!el.querySelector('.gl')) setHtml(el, goalsHtml(ctx.state, goals, stockpile, '', eta()));
            else {
                const now = eta();
                const { plans, totals, gearTotals, arrivals } = goalPlans(ctx.state, goals, now);
                drawStock(now);
                setHtml(el.querySelector('.gl-list')!, goalListHtml(ctx.state, plans, arrivals, now, stockpile !== null));
                setHtml(el.querySelector('.gl-totals')!, goalTotalsHtml(ctx.state, plans, totals, gearTotals));
                drawCands();
            }
            if (focusPending && ctx.state.master.size > 0) { focusPending = false; focusShipFromHash(); }
        };
        // 畫面先反映新順序，寫入失敗時明說並退回，不讓畫面與資料庫不一致。
        // 連續操作時較早的寫入失敗不退回：較新的寫入會整份換掉（saveGoals 是整份 transaction），退回反而蓋掉新狀態。
        let goalsSeq = 0, stockSeq = 0;
        const update = (next: RemodelGoal[]) => {
            const previous = goals;
            const seq = ++goalsSeq;
            goals = next;
            draw();
            saveGoals(next).catch(error => {
                if (seq !== goalsSeq) { saveFailed(error); return; }
                goals = previous;
                draw();
                saveFailed(error);
            });
        };
        function saveFailed(error: unknown) {
            const list = el.querySelector('.gl-list');
            if (list) insertHtml(list, 'afterbegin',
                `<div class="ov-empty">${esc(t('ov.glSaveFailed', { msg: String((error as Error)?.message ?? error) }))}</div>`);
        }
        const updateStock = (next: StockpileGoal | null) => {
            const previous = stockpile;
            const seq = ++stockSeq;
            stockpile = next;
            draw();
            saveStockpile(next).catch(error => {
                if (seq !== stockSeq) { saveFailed(error); return; }
                stockpile = previous;
                // 期限輸入框的值也要退回，所以整張卡重建。
                setHtml(el.querySelector('.gl-stock')!, '');
                draw();
                saveFailed(error);
            });
        };
        el.addEventListener('change', event => {
            const target = event.target as HTMLInputElement | HTMLSelectElement;
            if (target.classList.contains('gl-stype')) { drawCands(); return; }
            if (!target.classList.contains('gl-until-input') || !stockpile) return;
            updateStock({ until: untilOf(target.value) });
        });
        el.addEventListener('click', event => {
            const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.gl-act');
            if (!button || button.disabled) return;
            if (button.dataset.act === 'stock-add') {
                if (!stockpile) updateStock({ until: untilOf(el.querySelector<HTMLInputElement>('.gl-new-until')?.value) });
                return;
            }
            if (button.dataset.act === 'stock-remove') { updateStock(null); return; }
            const shipId = Number(button.dataset.ship);
            const index = goals.findIndex(goal => goal.shipId === shipId);
            const act = button.dataset.act;
            if (act === 'add') {
                const targetMst = Number(button.closest('tr')?.querySelector<HTMLSelectElement>('.gl-pick')?.value);
                if (index < 0 && targetMst > 0) update([...goals, { shipId, targetMst }]);
            } else if (act === 'remove' && index >= 0) {
                update(goals.filter(goal => goal.shipId !== shipId));
            } else if ((act === 'up' || act === 'down') && index >= 0) {
                const to = index + (act === 'up' ? -1 : 1);
                if (to < 0 || to >= goals.length) return;
                const next = [...goals];
                [next[index], next[to]] = [next[to], next[index]];
                update(next);
            }
        });
        el.addEventListener('input', event => {
            if (!(event.target as HTMLElement).classList.contains('gl-search')) return;
            drawCands();
        });
        ctx.onStateChange?.(() => { if (el.isConnected) draw(); });
        // 艦娘全覽的 #/goals?ship=<艦娘 id>：已有目標就捲到該卡片，否則展開新增區、定位候選列並聚焦目標下拉。
        // 兩者都找不到（不能改造或已不在名冊）時不做事；參數只用一次，用完從網址移除。
        const focusShipFromHash = () => {
            const param = hashParams().get('ship');
            if (param === null) return;
            clearHashParams();
            const shipId = Number(param);
            if (!Number.isSafeInteger(shipId) || shipId <= 0) return;
            const flash = (target: HTMLElement) => {
                target.scrollIntoView({ block: 'center' });
                target.classList.add('gl-flash');
                setTimeout(() => target.classList.remove('gl-flash'), 2000);
            };
            const card = el.querySelector<HTMLElement>(`.gl-card[data-ship="${shipId}"]`);
            if (card) { flash(card); return; }
            let row = el.querySelector<HTMLElement>(`.gl-cands tr[data-ship="${shipId}"]`);
            if (!row && (stype() !== 0 || search().trim() !== '')) {
                const searchInput = el.querySelector<HTMLInputElement>('.gl-search');
                const stypeSelect = el.querySelector<HTMLSelectElement>('.gl-stype');
                if (searchInput) searchInput.value = '';
                if (stypeSelect) stypeSelect.value = '0';
                drawCands();
                row = el.querySelector<HTMLElement>(`.gl-cands tr[data-ship="${shipId}"]`);
            }
            if (!row) return;
            el.querySelector<HTMLDetailsElement>('details.gl-add')!.open = true;
            flash(row);
            row.querySelector<HTMLSelectElement>('.gl-pick')?.focus({ preventScroll: true });
        };
        try {
            // 流量讀不到只影響湊齊日（顯示不可考），不擋住目標本身。
            [rows, flow] = await Promise.all([
                db.goals.toArray(),
                loadGoalFlow(ctx.state).catch(() => null),
            ]);
        } catch (error) {
            setHtml(el, `<div class="ov-empty">${esc(t('ov.loadFailed', { msg: String((error as Error)?.message ?? error) }))}</div>`);
            return;
        }
        // 讀 DB 期間切走了分區：不再畫進已卸下的 el，也不消耗網址參數。
        if (!el.isConnected) return;
        goals = goalsFromRows(rows);
        stockpile = stockpileFromRows(rows);
        loaded = true;
        draw();
    },
};
