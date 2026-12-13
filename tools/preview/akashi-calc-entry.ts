// 改修試算預覽的瀏覽器端入口：以正式 factorySection（含改修日程與改修試算子頁）在記憶體 IndexedDB 上跑，
// 依 ?scene= 走一個情境，把量測結果寫進 #measure。
// 資料：samples 的真實 master／port；持有裝備、道具與額外的持有艦是預覽專用的假資料。
import 'fake-indexeddb/auto';
import { GameState } from '../../utils/state';
import { setLang } from '../../utils/ui-i18n';
import { factorySection } from '../../entrypoints/overview/sections/factory';
import { CALC_SHORTCUT_EVENT } from '../../entrypoints/overview/sections/improve-plan';
import type { SectionContext } from '../../entrypoints/overview/sections/types';
import start2 from '../../samples/start2-master.json';
import port from '../../samples/slot_to_port.json';
import '../../utils/state-display';

const params = new URLSearchParams(location.search);
const lang = (window as unknown as { __lang?: Parameters<typeof setLang>[0] }).__lang ?? 'zh-TW';
setLang(lang);
document.documentElement.lang = lang;
if (params.get('theme') === 'light') document.documentElement.dataset.theme = 'light';
const width = Number(params.get('w')) || 1146;
const scene = params.get('scene') ?? 'empty';
const errors: string[] = [];
const origError = console.error;
console.error = (...args: unknown[]) => { errors.push(args.map(String).join(' ').slice(0, 300)); origError(...args); };

const state = new GameState();
state.applyEvent('api_start2/getData', start2);
state.applyEvent('api_port/port', (port as { api_data: unknown }).api_data);
// 假持有裝備：流星改 ★6、流星 ★0、94式高射装置 ★6，以及可消耗的 ★0 材料；
// make 情境另加流星改(友永隊) ★6 與 3 件 ★0 的流星改(熟練)：主線 ★6→★10 要 4 件，缺 1 件可選自製
let nextId = 900001;
const item = (mst: number, level = 0, locked = 0) => ({ api_id: nextId++, api_slotitem_id: mst, api_level: level, api_alv: 0, api_locked: locked });
state.applyEvent('api_get_member/slot_item', {
    api_slot_item: [
        item(52, 6), item(18, 0, 1), item(121, 6, 1),
        item(17), item(17), item(17), item(24), item(52), item(3), item(3), item(10), item(10),
        ...(params.get('scene') === 'make' ? [item(570, 6), item(466), item(466), item(466)] : []),
    ],
});
state.applyEvent('api_get_member/useitem', [{ api_id: 77, api_count: 1 }, { api_id: 70, api_count: 3 }]);
// 94式高射装置兩組改修秘書艦都持有（秋月型與摩耶改二），讓 ★6 起的段落需要提問
for (const [i, mst] of [330, 428].entries()) {
    if (![...state.ships.values()].some(ship => Number(ship.api_ship_id) === mst)) {
        state.ships.set(990001 + i, { api_id: 990001 + i, api_ship_id: mst, api_lv: 99, api_slot: [-1, -1, -1, -1, -1], api_slot_ex: 0 });
    }
}

// 改修日程的釘選（快速篩選情境用）：流星改、94式高射装置
localStorage.setItem('kc-improve-pins', JSON.stringify([52, 121]));

const subOf: Record<string, string> = { empty: 'calc', shortcut: 'improve', result: 'improve', assumed: 'calc', helper: 'calc' };
const gearOf: Record<string, number> = { assumed: 466, helper: 121, pick: 52, confirm: 18, make: 570 };
history.replaceState(null, '', `${location.pathname}${location.search}#/factory?sub=${subOf[scene] ?? 'calc'}${gearOf[scene] ? `&gear=${gearOf[scene]}` : ''}`);
const ctx: SectionContext = { rerender() { }, state, reloadState: async () => { }, onStateChange() { } };
const host = document.createElement('div');
host.className = 'ov-section-host';
const frame = document.getElementById('frame')!;
frame.style.width = `${width}px`;
frame.append(host);
await factorySection.render(host, ctx);
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
await wait(200);

const measure: Record<string, unknown> = { scene, width, lang, viewport: `${innerWidth}×${innerHeight}` };
const calcPage = () => host.querySelector<HTMLElement>('#fa-page-calc')!;
if (scene === 'shortcut' || scene === 'result') {
    // 從日程點流星改的試算鈕（日程範圍切到「全部」並搜尋，找得到正式按鈕就點它）
    const improve = host.querySelector<HTMLElement>('#fa-page-improve')!;
    improve.querySelector<HTMLButtonElement>('.ip-scope button[data-value="all"]')?.click();
    const search = improve.querySelector<HTMLInputElement>('.ip-search')!;
    search.value = '流星改';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const button = improve.querySelector<HTMLButtonElement>('.ip-calc[data-calc="52"]');
    measure.shortcutButton = !!button;
    if (button) button.click();
    else improve.dispatchEvent(new CustomEvent(CALC_SHORTCUT_EVENT, { bubbles: true, cancelable: true, detail: { gear: 52 } }));
    await wait(200);
    measure.hashAfterShortcut = location.hash;
    measure.startButton = calcPage().querySelector('.ac-start')?.textContent?.trim();
    calcPage().querySelector<HTMLButtonElement>('.ac-target')!.click();
    const dlg = calcPage().querySelector<HTMLDialogElement>('.ac-dlg')!;
    const input = dlg.querySelector<HTMLInputElement>('.ac-dlg-search')!;
    measure.defaultCat = dlg.querySelector('.ac-dlg-cat.on')?.getAttribute('data-cat');
    input.value = '流星改(熟練)';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    measure.dialog = {
        cat: dlg.querySelector('.ac-dlg-cat.on')?.getAttribute('data-cat'),
        options: [...dlg.querySelectorAll('[role="option"]')].map(opt => opt.textContent?.trim()).slice(0, 6),
        badge: dlg.querySelector('.ac-badge')?.textContent,
        active: dlg.querySelector('[role="option"].on')?.textContent?.trim(),
        focusInSearch: document.activeElement === input,
        listOverflowX: (() => { const l = dlg.querySelector<HTMLElement>('.ac-dlg-list')!; return l.scrollWidth > l.clientWidth; })(),
    };
    if (scene === 'result') {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await wait(100);
        measure.focusBack = document.activeElement?.classList.contains('ac-target');
    }
}
/** 對話框的版面量測：是否在視窗內、雙欄或收成上方單列、清單可視高度與水平溢位。 */
const measureDialog = (dlg: HTMLElement) => {
    const r = dlg.getBoundingClientRect();
    const shell = dlg.querySelector<HTMLElement>('.ac-dlg-shell')!;
    const cats = dlg.querySelector<HTMLElement>('.ac-dlg-cats')!;
    const list = dlg.querySelector<HTMLElement>('.ac-dlg-list')!;
    const row = dlg.querySelector<HTMLElement>('.ac-dlg-search-row')!;
    return {
        box: `${Math.round(r.width)}×${Math.round(r.height)}`,
        inViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        shellWidth: shell.clientWidth,
        cats: getComputedStyle(cats).flexDirection === 'row' ? '上方單列' : '左欄',
        listHeight: list.clientHeight,
        searchRowHeight: row.offsetHeight,
        overflowX: [shell, list, row, dlg.querySelector<HTMLElement>('.ac-dlg-head')!].some(node => node.scrollWidth > node.clientWidth + 1),
        options: dlg.querySelectorAll('[role="option"]').length,
        title: dlg.querySelector('.ac-dlg-title')?.textContent?.trim(),
    };
};
if (scene === 'pick' || scene === 'confirm') {
    const page = calcPage();
    if (scene === 'confirm') {
        // 流星 → 流星改（更新取得，目標星級為產出星級），再把起點換成持有 ★6 的流星改：須先確認目標星級
        page.querySelector<HTMLButtonElement>('.ac-up[data-to="52"]')?.click();
        await wait(50);
    }
    const mode = scene === 'confirm' ? 'start' : params.get('open') ?? 'target';
    page.querySelector<HTMLButtonElement>(mode === 'start' ? '.ac-start' : '.ac-target')!.click();
    const dlg = page.querySelector<HTMLDialogElement>('.ac-dlg')!;
    if (params.get('cat') || scene === 'confirm') dlg.querySelector<HTMLButtonElement>(`.ac-dlg-cat[data-cat="${params.get('cat') ?? 'all'}"]`)?.click();
    if (params.get('qf')) for (const cls of params.get('qf')!.split(',')) dlg.querySelector<HTMLButtonElement>(`.ac-dlg-${cls}`)?.click();
    if (scene === 'confirm') dlg.querySelector<HTMLElement>('[role="option"][id$="-s-52"]')?.click();
    await wait(50);
    measure.dialog = measureDialog(dlg);
    measure.quick = [...dlg.querySelectorAll<HTMLButtonElement>('.ac-dlg-qf')].map(b => `${b.textContent?.trim()}:${b.disabled ? '停用' : b.getAttribute('aria-pressed')}`);
    measure.groups = [...dlg.querySelectorAll('.ac-dlg-grp-h')].map(h => h.textContent?.trim());
    const confirm = dlg.querySelector<HTMLElement>('.ac-dlg-confirm')!;
    if (!confirm.hidden) measure.confirm = confirm.textContent?.trim();
    measure.media = ['(prefers-contrast: more)', '(forced-colors: active)', '(prefers-reduced-motion: reduce)'].filter(q => matchMedia(q).matches);
}
if (scene === 'make') {
    // 缺的 466 選「從流星改自製」；detail=1 時展開單件明細
    const page = calcPage();
    page.querySelector<HTMLButtonElement>('.ac-make-opt[data-gear="466"][data-start="52"]')?.click();
    await wait(50);
    if (params.get('detail')) page.querySelector<HTMLDetailsElement>('.ac-make-detail')!.open = true;
    await wait(50);
    measure.make = {
        buttons: [...page.querySelectorAll<HTMLButtonElement>('.ac-make-opt')].map(b => `${b.textContent?.trim()}:${b.getAttribute('aria-pressed')}`),
        tags: [...page.querySelectorAll('.ac-make-tag')].map(tag => tag.textContent?.trim()),
        splits: [...page.querySelectorAll('.ac-side-body .ac-row-note')].map(note => note.textContent?.trim()),
        plans: [...page.querySelectorAll('.ac-make-head')].map(head => head.textContent?.trim()),
        detailOpen: page.querySelector<HTMLDetailsElement>('.ac-make-detail')?.open,
        notes: [...page.querySelectorAll('.ac-notes li')].map(li => li.textContent?.trim()),
    };
}
if (scene !== 'shortcut' && scene !== 'pick' && scene !== 'confirm') {
    const page = calcPage();
    measure.hash = location.hash;
    measure.startButton = page.querySelector('.ac-start')?.textContent?.trim();
    measure.targetButton = page.querySelector('.ac-target')?.textContent?.trim();
    measure.endValue = page.querySelector<HTMLSelectElement>('.ac-end')?.value;
    measure.count = page.querySelector('.ac-count')?.textContent;
    measure.steps = page.querySelectorAll('.ac-step').length;
    measure.rows = page.querySelectorAll('.ac-side-body tbody tr').length;
    measure.question = page.querySelector('.ac-q-title')?.textContent;
    measure.questionOptions = page.querySelectorAll('.ac-q-opt').length;
    measure.startBodyRow = page.querySelector('.ac-start-row')?.textContent?.trim().slice(0, 80);
    const cols = page.querySelector<HTMLElement>('.ac-cols');
    if (cols) {
        const a = page.querySelector<HTMLElement>('.ac-steps-col')!, b = page.querySelector<HTMLElement>('.ac-side')!;
        measure.layout = `${cols.clientWidth}px ${a.offsetTop === b.offsetTop ? '雙欄' : '單欄'}`;
    }
}
measure.docOverflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth;
measure.frameOverflowX = [...frame.querySelectorAll<HTMLElement>('.ac, .ac-bar, .ac-table-wrap')].some(node => node.scrollWidth > node.clientWidth + 1);
measure.errors = errors;
document.getElementById('measure')!.textContent = JSON.stringify(measure);
