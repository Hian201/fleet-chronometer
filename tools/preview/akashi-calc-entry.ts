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
const width = Number(params.get('w')) || 1166;
const scene = params.get('scene') ?? 'empty';
const errors: string[] = [];
const origError = console.error;
console.error = (...args: unknown[]) => { errors.push(args.map(String).join(' ').slice(0, 300)); origError(...args); };

const state = new GameState();
state.applyEvent('api_start2/getData', start2);
state.applyEvent('api_port/port', (port as { api_data: unknown }).api_data);
// 假持有裝備：流星改 ★6、流星 ★0、94式高射装置 ★6，以及可消耗的 ★0 材料
let nextId = 900001;
const item = (mst: number, level = 0, locked = 0) => ({ api_id: nextId++, api_slotitem_id: mst, api_level: level, api_alv: 0, api_locked: locked });
state.applyEvent('api_get_member/slot_item', {
    api_slot_item: [
        item(52, 6), item(18, 0, 1), item(121, 6, 1),
        item(17), item(17), item(17), item(24), item(52), item(3), item(3), item(10), item(10),
    ],
});
state.applyEvent('api_get_member/useitem', [{ api_id: 77, api_count: 1 }, { api_id: 70, api_count: 3 }]);
// 94式高射装置兩組改修秘書艦都持有（秋月型與摩耶改二），讓 ★6 起的段落需要提問
for (const [i, mst] of [330, 428].entries()) {
    if (![...state.ships.values()].some(ship => Number(ship.api_ship_id) === mst)) {
        state.ships.set(990001 + i, { api_id: 990001 + i, api_ship_id: mst, api_lv: 99, api_slot: [-1, -1, -1, -1, -1], api_slot_ex: 0 });
    }
}

const subOf: Record<string, string> = { empty: 'calc', shortcut: 'improve', result: 'improve', assumed: 'calc', helper: 'calc' };
history.replaceState(null, '', `${location.pathname}${location.search}#/factory?sub=${subOf[scene] ?? 'calc'}${scene === 'assumed' ? '&gear=466' : scene === 'helper' ? '&gear=121' : ''}`);
const ctx: SectionContext = { rerender() { }, state, reloadState: async () => { }, onStateChange() { } };
const host = document.createElement('div');
host.className = 'ov-section-host';
const frame = document.getElementById('frame')!;
frame.style.width = `${width}px`;
frame.append(host);
await factorySection.render(host, ctx);
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
await wait(200);

const measure: Record<string, unknown> = { scene, width, lang };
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
if (scene !== 'shortcut') {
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
