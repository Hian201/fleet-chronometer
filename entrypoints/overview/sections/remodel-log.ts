// 改造紀錄：列出 db.materialUse 中的艦娘改造歷史與消耗（彈藥／鋼材／設計圖等道具為封包事實；
// 開發資材／高速建造材／改修資材等外部表推算項標註 ≈）。偏好只存 localStorage，不影響已擷取資料。
import type { OverviewSection } from './types';
import { db, type MaterialUseRow } from '@/utils/db';
import { t } from '@/utils/ui-i18n';
import { shipMatchesQuery } from '@/utils/name-search';
import { remodelStep, type RemodelCostKey, type RemodelStep } from '@/utils/remodel-goals';
import { remodelItemEntries } from '@/utils/remodel-cost-label';
import {
    dateEnd, dateStart, esc, fmtNum, fmtTs, loadJsonPrefs, paginate, parseColumnIds, parsePageSize, saveJsonPrefs,
} from '../lib';
import { insertHtml, setHtml } from '@/utils/safe-html';

const PREFS_KEY = 'kc-remodel-log-view';
type RemodelUseRow = Extract<MaterialUseRow, { kind: 'remodel' }>;
type ColumnId = 'time' | 'ship' | 'ammo' | 'steel' | 'items' | 'devmat' | 'torch' | 'screw';

export interface RemodelLogEntry {
    eventId: number;
    ts: number;
    shipId: number;
    fromMst: number;
    step: RemodelStep | null;
}

interface Column {
    id: ColumnId;
    labelKey: string;
    estimated?: boolean;
    cell(row: RemodelLogEntry, ctx: Parameters<OverviewSection['render']>[1]): string;
}

const unknownCell = () => `<span class="bl-unknown" title="${esc(t('ov.remodelUnknownTip'))}">${esc(t('ov.glUnknown'))}</span>`;

const materialCell = (key: Extract<RemodelCostKey, 'ammo' | 'steel' | 'devmat' | 'torch' | 'screw'>, estimated: boolean) =>
    (row: RemodelLogEntry) => {
        if (!row.step) return unknownCell();
        const amount = row.step.cost[key] ?? 0;
        if (amount <= 0) return `<span class="vl-none">–</span>`;
        const text = `${estimated ? '≈' : ''}${fmtNum(amount)}`;
        const title = estimated ? ` title="${esc(t('ov.glEstTitle'))}"` : '';
        return `<span class="vl-mat vl-mat-${key}"${title}>${esc(text)}</span>`;
    };

const shipCell = (row: RemodelLogEntry, ctx: Parameters<OverviewSection['render']>[1]) => {
    const fromName = ctx.state.shipName(row.fromMst);
    const toName = row.step ? ctx.state.shipName(row.step.to) : '';
    return toName
        ? `<span>${esc(fromName)}</span><span class="vl-remodel-arrow"> → </span><span class="vl-result">${esc(toName)}</span>`
        : `<span class="vl-result">${esc(fromName)}</span>`;
};

const itemsCell = (row: RemodelLogEntry, ctx: Parameters<OverviewSection['render']>[1]) => {
    if (!row.step) return unknownCell();
    const items = remodelItemEntries(ctx.state, row.step.cost);
    if (!items.length) return `<span class="vl-none">–</span>`;
    const sep = esc(t('ui.listSep'));
    return items.map(item =>
        `<span${item.estimated ? ` title="${esc(t('ov.glEstTitle'))}"` : ''}>${item.estimated ? '≈' : ''}${esc(item.label)} ×${item.count}</span>`).join(sep);
};

const COLUMNS: Column[] = [
    { id: 'time', labelKey: 'ov.buildColTime', cell: row => `<time>${esc(fmtTs(row.ts))}</time>` },
    { id: 'ship', labelKey: 'ov.remodelColShip', cell: shipCell },
    { id: 'ammo', labelKey: 'mat.ammo.full', cell: materialCell('ammo', false) },
    { id: 'steel', labelKey: 'mat.steel.full', cell: materialCell('steel', false) },
    { id: 'items', labelKey: 'ov.remodelColItems', cell: itemsCell },
    { id: 'devmat', labelKey: 'mat.devmat.full', estimated: true, cell: materialCell('devmat', true) },
    { id: 'torch', labelKey: 'mat.torch.full', estimated: true, cell: materialCell('torch', true) },
    { id: 'screw', labelKey: 'mat.screw.full', estimated: true, cell: materialCell('screw', true) },
];

const PAGE_SIZES = [20, 50, 100, 0] as const;
type PageSize = typeof PAGE_SIZES[number];
interface Prefs { cols: ColumnId[]; size: PageSize; }
const defaultPrefs = (): Prefs => ({ cols: COLUMNS.map(column => column.id), size: 20 });

function loadPrefs(): Prefs {
    const fallback = defaultPrefs();
    return loadJsonPrefs(PREFS_KEY, fallback, raw => {
        const r = raw as { cols?: unknown; size?: unknown } | null;
        return {
            cols: parseColumnIds(r?.cols, COLUMNS, fallback.cols),
            size: parsePageSize(r?.size, PAGE_SIZES, fallback.size),
        };
    });
}
function savePrefs(prefs: Prefs) { saveJsonPrefs(PREFS_KEY, prefs); }

/** 純 HTML 表格建構（供分區與測試共用）。 */
export function remodelLogTableHtml(
    rows: RemodelLogEntry[],
    colIds: readonly ColumnId[],
    ctx: Parameters<OverviewSection['render']>[1],
): string {
    const cols = COLUMNS.filter(column => colIds.includes(column.id));
    return `<div class="vl-table-wrap"><table class="vl-table"><thead><tr>${cols.map(column => {
        const label = `${column.estimated ? '≈' : ''}${t(column.labelKey)}`;
        const title = column.estimated ? ` title="${esc(t('ov.glEstTitle'))}"` : '';
        return `<th class="vl-c-${column.id}"${title}>${esc(label)}</th>`;
    }).join('')}</tr></thead><tbody>${rows.map(row =>
        `<tr>${cols.map(column => `<td class="vl-c-${column.id}">${column.cell(row, ctx)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export const remodelLogSection: OverviewSection = {
    id: 'remodel-log', titleKey: 'ov.remodelLog',
    async render(el, ctx) {
        const prefs = loadPrefs();
        let page = 1;
        setHtml(el, `<div class="vl"><div class="ov-toolbar vl-bar">
            <span class="vl-count"></span>
            <input class="rs-search vl-ship" type="search" autocomplete="off" list="vl-remodel-ships" placeholder="${esc(t('ov.remodelFilterShip'))}">
            <label class="rs-inline vl-date"><span>${esc(t('ov.buildFilterTime'))}</span><input type="date" class="vl-from" aria-label="${esc(t('ov.buildFilterFrom'))}"><span>–</span><input type="date" class="vl-to" aria-label="${esc(t('ov.buildFilterTo'))}"></label>
            <label class="rs-inline"><span>${esc(t('ov.rsPageSize'))}</span><select class="vl-size">${PAGE_SIZES.map(size =>
                `<option value="${size}" ${size === prefs.size ? 'selected' : ''}>${size === 0 ? esc(t('ov.rsAll')) : size}</option>`).join('')}</select></label>
            <span class="grow"></span><details class="rs-colmenu vl-colmenu"><summary class="ov-btn">${esc(t('ov.buildColumns'))}</summary>
                <div class="rs-colbox">${COLUMNS.map(column => `<label class="eo-chip"><input type="checkbox" class="vl-col" value="${column.id}" ${prefs.cols.includes(column.id) ? 'checked' : ''}>${esc(t(column.labelKey))}</label>`).join('')}</div>
            </details></div><div class="vl-body"><div class="ov-empty">${esc(t('ov.loading'))}</div></div><div class="rs-pager vl-pager" hidden></div></div>`);
        const body = el.querySelector<HTMLElement>('.vl-body')!;
        const count = el.querySelector<HTMLElement>('.vl-count')!;
        const pager = el.querySelector<HTMLElement>('.vl-pager')!;
        const shipFilter = el.querySelector<HTMLInputElement>('.vl-ship')!;
        const fromFilter = el.querySelector<HTMLInputElement>('.vl-from')!;
        const toFilter = el.querySelector<HTMLInputElement>('.vl-to')!;
        const draw = (rows: RemodelLogEntry[]) => {
            const from = dateStart(fromFilter.value);
            const to = dateEnd(toFilter.value);
            const query = shipFilter.value;
            const filtered = rows.filter(row =>
                (shipMatchesQuery(row.fromMst, query, ctx.state.shipName(row.fromMst))
                    || (row.step !== null && shipMatchesQuery(row.step.to, query, ctx.state.shipName(row.step.to))))
                && (from == null || row.ts >= from) && (to == null || row.ts <= to));
            const p = paginate(filtered, prefs.size, page);
            page = p.page;
            count.textContent = t('ov.remodelCount', { n: filtered.length });
            setHtml(body, p.rows.length
                ? remodelLogTableHtml(p.rows, prefs.cols, ctx)
                : `<div class="ov-empty">${esc(t('ov.remodelNone'))}</div>`);
            setHtml(pager, p.pageCount > 1
                ? `<button type="button" class="ov-btn vl-page" data-page="prev" ${page <= 1 ? 'disabled' : ''}>‹</button><span class="rs-pageno">${esc(t('ov.rsPageOf', { page, pages: p.pageCount }))}</span><button type="button" class="ov-btn vl-page" data-page="next" ${page >= p.pageCount ? 'disabled' : ''}>›</button>`
                : '');
            pager.hidden = p.pageCount <= 1;
        };
        try {
            const raw = (await db.materialUse.where('kind').equals('remodel').toArray()) as RemodelUseRow[];
            const rows: RemodelLogEntry[] = raw
                .sort((a, b) => b.ts - a.ts || b.eventId - a.eventId)
                .map(row => ({
                    eventId: row.eventId,
                    ts: row.ts,
                    shipId: row.shipId,
                    fromMst: row.fromMst,
                    step: remodelStep(ctx.state, row.fromMst),
                }));
            const names = [...new Set(rows.flatMap(row => [
                ctx.state.shipName(row.fromMst),
                row.step ? ctx.state.shipName(row.step.to) : '',
            ]).filter(Boolean))];
            insertHtml(shipFilter, 'afterend', `<datalist id="vl-remodel-ships">${names.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>`);
            draw(rows);
            const changed = () => { page = 1; draw(rows); };
            [shipFilter, fromFilter, toFilter].forEach(input => input.addEventListener('input', changed));
            el.querySelector<HTMLSelectElement>('.vl-size')!.addEventListener('change', event => {
                prefs.size = Number((event.currentTarget as HTMLSelectElement).value) as PageSize; page = 1; savePrefs(prefs); draw(rows);
            });
            el.querySelectorAll<HTMLInputElement>('.vl-col').forEach(box => box.addEventListener('change', () => {
                const checked = new Set([...el.querySelectorAll<HTMLInputElement>('.vl-col')].filter(input => input.checked).map(input => input.value as ColumnId));
                if (!checked.size) { box.checked = true; return; }
                prefs.cols = COLUMNS.filter(column => checked.has(column.id)).map(column => column.id); savePrefs(prefs); draw(rows);
            }));
            pager.addEventListener('click', event => {
                const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.vl-page');
                if (!button) return;
                page += button.dataset.page === 'next' ? 1 : -1; draw(rows);
            });
        } catch (error) { count.textContent = ''; setHtml(body, `<div class="ov-empty">${esc(String(error))}</div>`); }
    },
};
