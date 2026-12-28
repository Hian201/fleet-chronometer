// 開發紀錄：以可選欄位的詳細清單取代流水帳。偏好只存 localStorage，不影響已擷取資料。
import type { OverviewSection } from './types';
import { db, type FactoryLogRow } from '@/utils/db';
import { t } from '@/utils/ui-i18n';
import { gearMatchesQuery, shipMatchesQuery } from '@/utils/name-search';
import {
    dateEnd, dateStart, esc, fmtTs, loadJsonPrefs, paginate, parseColumnIds, parsePageSize, saveJsonPrefs,
} from '../lib';
import { insertHtml, setHtml } from '@/utils/safe-html';

const PREFS_KEY = 'kc-dev-log-view';
type ColumnId = 'time' | 'result' | 'fuel' | 'ammo' | 'steel' | 'bauxite' | 'devmat' | 'secretary';
export interface DevelopmentRow extends FactoryLogRow { resultMst?: number; resultIndex: number; }
interface Column { id: ColumnId; labelKey: string; cell(row: DevelopmentRow, ctx: Parameters<OverviewSection['render']>[1]): string; }

export function expandDevelopRows(source: readonly FactoryLogRow[]): DevelopmentRow[] {
    return source.flatMap(row => (row.results?.length ? row.results : [{ mst: undefined }])
        .map((result, resultIndex) => ({
            ...row,
            resultMst: result.mst,
            resultIndex,
        })));
}

/** 開發畫面每項資源可投入的範圍（遊戲固定 10～300）。 */
export const DEV_RECIPE_MIN = 10;
export const DEV_RECIPE_MAX = 300;

/** 該次開發的試行次數（三連開發為 3）；缺成果陣列的舊列視為 1 次。 */
const trialsOf = (row: FactoryLogRow) => Math.max(row.results?.length ?? 0, 1);

/** 由紀錄反推的單次配方（四項資源 ÷ 試行次數）；除不盡時保留小數，好讓編輯框標出它不是合理配方。 */
export function developRecipeOf(row: FactoryLogRow): number[] {
    const n = trialsOf(row);
    return [0, 1, 2, 3].map(i => Math.round(((row.used[i] ?? 0) / n) * 100) / 100);
}

export function isValidDevelopRecipe(recipe: readonly number[]): boolean {
    return recipe.length === 4
        && recipe.every(v => Number.isInteger(v) && v >= DEV_RECIPE_MIN && v <= DEV_RECIPE_MAX);
}

/**
 * 編輯模式的寫回計畫：勾選刪除的整次開發（三連開發整組）從 db.factory 刪除；
 * 修正配方的列依現行規則重算消耗——四項資源＝單次配方 × 試行次數，開發資材＝成功件數
 * （失敗不消耗，見 docs/engineering/records.md）。同一筆既刪除又修正時以刪除為準。
 */
export function planDevelopEdit(
    source: readonly FactoryLogRow[],
    deletes: ReadonlySet<number>,
    recipes: ReadonlyMap<number, readonly number[]>,
): { deleteIds: number[]; putRows: FactoryLogRow[]; nextSource: FactoryLogRow[] } {
    const deleteIds: number[] = [];
    const putRows: FactoryLogRow[] = [];
    const nextSource: FactoryLogRow[] = [];
    for (const row of source) {
        if (deletes.has(row.eventId)) { deleteIds.push(row.eventId); continue; }
        const recipe = recipes.get(row.eventId);
        if (!recipe) { nextSource.push(row); continue; }
        if (!isValidDevelopRecipe(recipe)) throw new RangeError(`invalid develop recipe for event ${row.eventId}`);
        const n = trialsOf(row);
        const devmat = row.results?.length ? row.results.filter(result => result.mst > 0).length : (row.used[6] ?? 0);
        const updated: FactoryLogRow = { ...row, used: [...recipe.map(v => v * n), 0, 0, devmat, 0] };
        putRows.push(updated);
        nextSource.push(updated);
    }
    return { deleteIds, putRows, nextSource };
}

/**
 * 單列（一次試行）的消耗。db.factory 一次開發只存一筆總和，三連開發拆成三列時每列只顯示自己那次：
 * 四項資源為總和 ÷ 試行次數；開發資材在總和等於成功件數時逐件記 1／0（成功才消耗），
 * 否則（現行規則之前記下的舊列）平均分攤，讓各列加總仍等於原紀錄。
 */
export function attemptUsed(row: DevelopmentRow, index: number): number {
    const n = trialsOf(row);
    const total = row.used[index] ?? 0;
    if (index === 6 && row.results?.length) {
        const successes = row.results.filter(result => result.mst > 0).length;
        if (total === successes) return row.resultMst != null && row.resultMst > 0 ? 1 : 0;
    }
    return Math.round((total / n) * 100) / 100;
}

// 配方的 0 是真實數值而不是缺值，故一律顯示，讓各欄能直接縱向比較。
const materialCell = (index: number, id: Exclude<ColumnId, 'time' | 'result' | 'secretary'>) => (row: DevelopmentRow) =>
    `<span class="vl-mat vl-mat-${id}">${esc(String(attemptUsed(row, index)))}</span>`;

const resultName = (row: DevelopmentRow, ctx: Parameters<OverviewSection['render']>[1]) =>
    row.resultMst == null ? '' : row.resultMst <= 0 ? t('factory.devFail') : ctx.state.gearName(row.resultMst);

const resultCell = (row: DevelopmentRow, ctx: Parameters<OverviewSection['render']>[1]) => {
    if (row.resultMst == null) return `<span class="vl-none">–</span>`;
    if (row.resultMst <= 0) return `<span class="vl-fail">${esc(t('factory.devFail'))}</span>`;
    const name = resultName(row, ctx);
    return `<span class="vl-result" title="${esc(name)}">${esc(name)}</span>`;
};

const COLUMNS: Column[] = [
    { id: 'time', labelKey: 'ov.buildColTime', cell: row => `<time>${esc(fmtTs(row.ts))}</time>` },
    { id: 'result', labelKey: 'ov.devColResult', cell: resultCell },
    { id: 'fuel', labelKey: 'mat.fuel.full', cell: materialCell(0, 'fuel') },
    { id: 'ammo', labelKey: 'mat.ammo.full', cell: materialCell(1, 'ammo') },
    { id: 'steel', labelKey: 'mat.steel.full', cell: materialCell(2, 'steel') },
    { id: 'bauxite', labelKey: 'mat.bauxite.full', cell: materialCell(3, 'bauxite') },
    { id: 'devmat', labelKey: 'mat.devmat.full', cell: materialCell(6, 'devmat') },
    { id: 'secretary', labelKey: 'ov.buildColSecretary', cell: (row, ctx) => esc(ctx.state.shipName(row.secretary)) },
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

const RECIPE_INDEX: Partial<Record<ColumnId, number>> = { fuel: 0, ammo: 1, steel: 2, bauxite: 3 };

/** 編輯中的狀態：勾選刪除的 eventId、改過的單次配方，以及原始配方（輸入框預設值）。 */
export interface DevelopEditView {
    deletes: ReadonlySet<number>;
    recipes: ReadonlyMap<number, readonly number[]>;
}

/**
 * 表格 HTML。編輯模式多一欄刪除核取方塊（三連開發的各列共用同一個 eventId，一起勾選），
 * 並把每次開發第一列的燃／彈／鋼／鋁換成單次配方輸入框；其餘列留空，避免同一配方出現多個輸入框。
 */
export function devLogTableHtml(
    rows: DevelopmentRow[],
    cols: Column[],
    ctx: Parameters<OverviewSection['render']>[1],
    edit?: DevelopEditView,
) {
    const headSel = edit ? '<th class="vl-c-sel"></th>' : '';
    return `<div class="vl-table-wrap"><table class="vl-table${edit ? ' vl-editing' : ''}"><thead><tr>${headSel}${cols.map(column =>
        `<th class="vl-c-${column.id}">${esc(t(column.labelKey))}</th>`).join('')}</tr></thead><tbody>${rows.map(row => {
        if (!edit) return `<tr>${cols.map(column => `<td class="vl-c-${column.id}">${column.cell(row, ctx)}</td>`).join('')}</tr>`;
        const id = row.eventId;
        const marked = edit.deletes.has(id);
        const time = fmtTs(row.ts);
        const aria = t('ov.devEditDeleteAria', { time, result: resultName(row, ctx) || '–' });
        const recipe = edit.recipes.get(id) ?? developRecipeOf(row);
        const cell = (column: Column) => {
            const index = RECIPE_INDEX[column.id];
            if (index === undefined) return column.cell(row, ctx);
            if (row.resultIndex > 0) return '';
            const label = t('ov.devEditRecipeAria', { time, mat: t(column.labelKey) });
            return `<input type="number" class="vl-recipe" data-event-id="${id}" data-mat="${index}" min="${DEV_RECIPE_MIN}" max="${DEV_RECIPE_MAX}" step="1" inputmode="numeric" value="${recipe[index]}" aria-label="${esc(label)}">`;
        };
        return `<tr data-event-id="${id}"${marked ? ' class="vl-selected"' : ''}><td class="vl-c-sel"><input type="checkbox" class="vl-pick" data-event-id="${id}" aria-label="${esc(aria)}"${marked ? ' checked' : ''}></td>${cols.map(column =>
            `<td class="vl-c-${column.id}">${cell(column)}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
}

export const devLogSection: OverviewSection = {
    id: 'dev-log', titleKey: 'ov.devLog',
    async render(el, ctx) {
        const prefs = loadPrefs();
        let page = 1;
        // 編輯模式：一顆「編輯／取消」切換；同一模式內可修正單次配方，也可勾選整次刪除，按「儲存」一次寫回。
        let editing = false;
        let saving = false;
        const deletes = new Set<number>();
        const recipes = new Map<number, number[]>();
        let originals = new Map<number, number[]>();
        setHtml(el, `<div class="vl"><div class="ov-toolbar vl-bar">
            <span class="vl-count"></span>
            <input class="rs-search vl-secretary" type="search" autocomplete="off" list="vl-secretaries" placeholder="${esc(t('ov.buildFilterSecretary'))}">
            <input class="rs-search vl-result-filter" type="search" autocomplete="off" list="vl-results" placeholder="${esc(t('ov.devFilterResult'))}">
            <label class="rs-inline vl-date"><span>${esc(t('ov.buildFilterTime'))}</span><input type="date" class="vl-from" aria-label="${esc(t('ov.buildFilterFrom'))}"><span>–</span><input type="date" class="vl-to" aria-label="${esc(t('ov.buildFilterTo'))}"></label>
            <label class="rs-inline"><span>${esc(t('ov.rsPageSize'))}</span><select class="vl-size">${PAGE_SIZES.map(size =>
                `<option value="${size}" ${size === prefs.size ? 'selected' : ''}>${size === 0 ? esc(t('ov.rsAll')) : size}</option>`).join('')}</select></label>
            <span class="grow"></span>
            <button type="button" class="ov-btn vl-edit-save" hidden></button>
            <button type="button" class="ov-btn vl-edit-toggle" aria-pressed="false" hidden>${esc(t('ov.devEdit'))}</button>
            <details class="rs-colmenu vl-colmenu"><summary class="ov-btn">${esc(t('ov.devColumns'))}</summary>
                <div class="rs-colbox">${COLUMNS.map(column => `<label class="eo-chip"><input type="checkbox" class="vl-col" value="${column.id}" ${prefs.cols.includes(column.id) ? 'checked' : ''}>${esc(t(column.labelKey))}</label>`).join('')}</div>
            </details></div><p class="vl-edit-hint" hidden>${esc(t('ov.devEditHint'))}</p><div class="vl-body"><div class="ov-empty">${esc(t('ov.loading'))}</div></div><div class="rs-pager vl-pager" hidden></div></div>`);
        const body = el.querySelector<HTMLElement>('.vl-body')!;
        const count = el.querySelector<HTMLElement>('.vl-count')!;
        const pager = el.querySelector<HTMLElement>('.vl-pager')!;
        const editBtn = el.querySelector<HTMLButtonElement>('.vl-edit-toggle')!;
        const saveBtn = el.querySelector<HTMLButtonElement>('.vl-edit-save')!;
        const hint = el.querySelector<HTMLElement>('.vl-edit-hint')!;
        const secretaryFilter = el.querySelector<HTMLInputElement>('.vl-secretary')!;
        const resultFilter = el.querySelector<HTMLInputElement>('.vl-result-filter')!;
        const fromFilter = el.querySelector<HTMLInputElement>('.vl-from')!;
        const toFilter = el.querySelector<HTMLInputElement>('.vl-to')!;
        let sourceRows: FactoryLogRow[] = [];
        let rows: DevelopmentRow[] = [];
        const load = (next: FactoryLogRow[]) => {
            sourceRows = next;
            rows = expandDevelopRows(sourceRows);
            originals = new Map(sourceRows.map(row => [row.eventId, developRecipeOf(row)]));
        };
        const resetEdit = () => { editing = false; deletes.clear(); recipes.clear(); };
        const syncEditBar = () => {
            if (!rows.length) resetEdit();
            editBtn.hidden = !rows.length;
            editBtn.textContent = t(editing ? 'ov.devEditCancel' : 'ov.devEdit');
            editBtn.setAttribute('aria-pressed', String(editing));
            editBtn.disabled = saving;
            hint.hidden = !editing;
            const fixes = [...recipes.keys()].filter(id => !deletes.has(id));
            const invalid = fixes.some(id => !isValidDevelopRecipe(recipes.get(id)!));
            const n = deletes.size + fixes.length;
            saveBtn.hidden = !editing || n === 0;
            saveBtn.textContent = t('ov.devEditSave', { n });
            saveBtn.classList.toggle('danger', deletes.size > 0);
            saveBtn.disabled = saving || invalid;
            saveBtn.title = invalid ? t('ov.devEditInvalid') : '';
        };
        const draw = () => {
            const cols = COLUMNS.filter(column => prefs.cols.includes(column.id));
            const from = dateStart(fromFilter.value);
            const to = dateEnd(toFilter.value);
            const filtered = rows.filter(row =>
                shipMatchesQuery(row.secretary, secretaryFilter.value, ctx.state.shipName(row.secretary))
                && gearMatchesQuery(row.resultMst != null && row.resultMst > 0 ? row.resultMst : undefined, resultFilter.value, resultName(row, ctx))
                && (from == null || row.ts >= from) && (to == null || row.ts <= to));
            const p = paginate(filtered, prefs.size, page);
            page = p.page;
            count.textContent = t('ov.devCount', { n: filtered.length });
            setHtml(body, p.rows.length
                ? devLogTableHtml(p.rows, cols, ctx, editing ? { deletes, recipes } : undefined)
                : `<div class="ov-empty">${esc(t('factory.none'))}</div>`);
            setHtml(pager, p.pageCount > 1 ? `<button type="button" class="ov-btn vl-page" data-page="prev" ${page <= 1 ? 'disabled' : ''}>‹</button><span class="rs-pageno">${esc(t('ov.rsPageOf', { page, pages: p.pageCount }))}</span><button type="button" class="ov-btn vl-page" data-page="next" ${page >= p.pageCount ? 'disabled' : ''}>›</button>` : '');
            pager.hidden = p.pageCount <= 1;
            syncEditBar();
        };
        try {
            // 反向整表讀取先正向讀再在 JS 反轉：Dexie 的 .reverse() 在瀏覽器沒有 getAllRecords 時退回逐筆游標。
            load((await db.factory.where('kind').equals('develop').toArray()).reverse());
            const options = (names: string[]) => [...new Set(names.filter(Boolean))]
                .map(name => `<option value="${esc(name)}"></option>`).join('');
            insertHtml(secretaryFilter, 'afterend', `<datalist id="vl-secretaries">${options(rows.map(row => ctx.state.shipName(row.secretary)))}</datalist>`);
            insertHtml(resultFilter, 'afterend', `<datalist id="vl-results">${options(rows.map(row => resultName(row, ctx)))}</datalist>`);
            draw();
            const changed = () => { page = 1; draw(); };
            [secretaryFilter, resultFilter, fromFilter, toFilter].forEach(input => input.addEventListener('input', changed));
            el.querySelector<HTMLSelectElement>('.vl-size')!.addEventListener('change', event => {
                prefs.size = Number((event.currentTarget as HTMLSelectElement).value) as PageSize; page = 1; savePrefs(prefs); draw();
            });
            el.querySelectorAll<HTMLInputElement>('.vl-col').forEach(box => box.addEventListener('change', () => {
                const checked = new Set([...el.querySelectorAll<HTMLInputElement>('.vl-col')].filter(input => input.checked).map(input => input.value as ColumnId));
                if (!checked.size) { box.checked = true; return; }
                prefs.cols = COLUMNS.filter(column => checked.has(column.id)).map(column => column.id); savePrefs(prefs); draw();
            }));
            pager.addEventListener('click', event => {
                const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.vl-page');
                if (!button) return;
                page += button.dataset.page === 'next' ? 1 : -1; draw();
            });
            editBtn.addEventListener('click', () => {
                const wasEditing = editing;
                resetEdit();
                editing = !wasEditing;
                draw();
            });
            // 輸入中只更新狀態與工具列，不重繪表格，游標與輸入框才不會跳掉。
            body.addEventListener('input', event => {
                const input = (event.target as HTMLElement).closest<HTMLInputElement>('.vl-recipe');
                if (!input) return;
                const id = Number(input.dataset.eventId);
                const original = originals.get(id);
                if (!original) return;
                const next = [...(recipes.get(id) ?? original)];
                next[Number(input.dataset.mat)] = input.value === '' ? Number.NaN : Number(input.value);
                if (next.every((v, i) => v === original[i])) recipes.delete(id); else recipes.set(id, next);
                syncEditBar();
            });
            body.addEventListener('change', event => {
                const box = (event.target as HTMLElement).closest<HTMLInputElement>('.vl-pick');
                if (!box) return;
                const id = Number(box.dataset.eventId);
                if (box.checked) deletes.add(id); else deletes.delete(id);
                body.querySelectorAll<HTMLInputElement>(`.vl-pick[data-event-id="${id}"]`).forEach(other => { other.checked = box.checked; });
                body.querySelectorAll(`tr[data-event-id="${id}"]`).forEach(tr => tr.classList.toggle('vl-selected', box.checked));
                syncEditBar();
            });
            saveBtn.addEventListener('click', async () => {
                const fix = [...recipes.keys()].filter(id => !deletes.has(id)).length;
                if (!deletes.size && !fix) return;
                if (!confirm(t('ov.devEditConfirm', { del: deletes.size, fix }))) return;
                saving = true;
                syncEditBar();
                try {
                    const plan = planDevelopEdit(sourceRows, deletes, recipes);
                    await db.transaction('rw', db.factory, async () => {
                        if (plan.deleteIds.length) await db.factory.bulkDelete(plan.deleteIds);
                        if (plan.putRows.length) await db.factory.bulkPut(plan.putRows);
                    });
                    load(plan.nextSource);
                    resetEdit();
                } catch (error) {
                    alert(t('ov.devEditFailed', { msg: String((error as Error)?.message ?? error) }));
                } finally {
                    saving = false;
                    draw();
                }
            });
        } catch (error) { count.textContent = ''; setHtml(body, `<div class="ov-empty">${esc(String(error))}</div>`); }
    },
};
