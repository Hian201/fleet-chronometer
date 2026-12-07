// 各分區工具列共用的「CSV」選單：下載／複製／匯入收成一顆原生 <details> 按鈕。
// 選項沿用各分區原本的按鈕 class，綁定邏輯（含 bindImportPanel）不必改。
import { esc } from './lib';

export interface CsvMenuItem {
    /** 選項按鈕的 class（不含 ov-btn），例如 `bl-csv`。 */
    cls: string;
    label: string;
    /** 點了不收選單：複製要留在畫面上顯示「已複製」回饋。 */
    keepOpen?: boolean;
    /** 額外屬性（已 escape），例如匯入切換鈕的 aria-expanded。 */
    attrs?: string;
}

export function csvMenuHtml(items: CsvMenuItem[]): string {
    return `<details class="csv-menu">
                <summary class="ov-btn">${esc('CSV')}</summary>
                <div class="csv-menu-list">${items.map(item =>
                    `<button type="button" class="ov-btn ${item.cls}"${item.keepOpen ? ' data-keep-open' : ''}${item.attrs ? ' ' + item.attrs : ''}>${esc(item.label)}</button>`).join('')}</div>
            </details>`;
}

/** 點選項後收起（複製除外）；點選單外或 Esc 收起（§4.4b）。 */
export function bindCsvMenu(root: ParentNode, signal?: AbortSignal): void {
    const menu = root.querySelector<HTMLDetailsElement>('.csv-menu');
    if (!menu) return;
    const list = menu.querySelector<HTMLElement>('.csv-menu-list')!;
    // 預設從按鈕左緣往右展開；超出工具列右緣才改貼齊按鈕右緣往左展開。
    // toggle 事件晚於開啟後的第一次繪製，量測前選單以 visibility 隱藏（仍參與排版、可量測），
    // 避免先閃在錯的一側。
    menu.addEventListener('toggle', () => {
        menu.classList.remove('csv-menu-end', 'csv-menu-placed');
        if (!menu.open) return;
        const bound = menu.parentElement?.getBoundingClientRect();
        if (bound && list.getBoundingClientRect().right > bound.right) menu.classList.add('csv-menu-end');
        menu.classList.add('csv-menu-placed');
    });
    list.addEventListener('click', event => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
        if (button && !button.hasAttribute('data-keep-open')) menu.open = false;
    });
    const doc = menu.ownerDocument;
    doc.addEventListener('click', event => {
        if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
    }, { signal });
    doc.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !menu.open) return;
        menu.open = false;
        menu.querySelector('summary')?.focus();
    }, { signal });
}
