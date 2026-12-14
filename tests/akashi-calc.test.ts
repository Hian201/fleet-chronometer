// 工廠「改修試算」子頁的介面層：GameState → 純函式輸入、選擇器清單、日程捷徑與 DOM 狀態保留。
// master 與艦隊取自 samples（真實封包）；持有裝備是測試用的假資料。
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameState } from '../utils/state';
import { setLang, t } from '../utils/ui-i18n';
import { AKASHI_COST_BLOCKS } from '../utils/akashi-cost-data';
import {
    CALC_PREFS_KEY, DEFAULT_CALC_PREFS, akashiCalcSection, applyRoute, applyShortcut, applyStartSwitch, autoPickBody, calcInstances,
    calcCountText, emptyCalcSel, evaluateCalc, loadCalcPrefs, onInventoryLoaded, parseCalcPrefs, planStartSwitch, takeGearParam,
} from '../entrypoints/overview/sections/akashi-calc';
import { rankedRoutesFor, startPickerList, targetPickerList } from '../entrypoints/overview/sections/akashi-calc-picker';
import { FACTORY_SUBS, factorySection, resolveFactorySub } from '../entrypoints/overview/sections/factory';
import { CALC_SHORTCUT_EVENT } from '../entrypoints/overview/sections/improve-plan';
import type { SectionContext } from '../entrypoints/overview/sections/types';
import '../utils/state-display';

const readJson = (rel: string) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const start2 = readJson('samples/start2-master.json');
const port = readJson('samples/slot_to_port.json').api_data;

const RYUSEI = 18, RYUSEI_KAI = 52, SKILLED = 466, TYPE94 = 121, TEN_CM = 3, KAI_TOMONAGA = 570;

type Item = [mst: number, level: number, locked?: number];
function makeState(items: Item[] | null): GameState {
    const state = new GameState();
    state.applyEvent('api_start2/getData', start2);
    state.applyEvent('api_port/port', port);
    if (items) {
        state.applyEvent('api_get_member/slot_item', {
            api_slot_item: items.map(([mst, level, locked = 0], i) => ({ api_id: 800001 + i, api_slotitem_id: mst, api_level: level, api_alv: 0, api_locked: locked })),
        });
    }
    return state;
}

beforeEach(() => setLang('zh-TW'));
afterEach(() => { vi.unstubAllGlobals(); });

describe('子分頁登記', () => {
    it('改修試算排在改修日程與改造之間，網址 sub=calc 可直接進入；預設頁仍是日程', () => {
        const keys = FACTORY_SUBS.map(sub => sub.key);
        expect(keys.indexOf('calc')).toBe(keys.indexOf('improve') + 1);
        expect(keys.indexOf('remodel')).toBe(keys.indexOf('calc') + 1);
        expect(resolveFactorySub('calc', null)).toBe('calc');
        expect(resolveFactorySub(null, null)).toBe('improve');
    });

    it('全部起點都有普通改修配方（捷徑一律直接升星）', () => {
        const gears = new Set(AKASHI_COST_BLOCKS.map(block => block.gear));
        expect([...gears].filter(gear => !AKASHI_COST_BLOCKS.some(block => block.gear === gear && block.stages.length > 0))).toEqual([]);
    });
});

describe('偏好 kc-factory-calc', () => {
    it('解析失敗或欄位不合法時回預設', () => {
        expect(parseCalcPrefs(null)).toEqual(DEFAULT_CALC_PREFS);
        expect(parseCalcPrefs({ strategy: 'oops', showSteps: 'yes' })).toEqual(DEFAULT_CALC_PREFS);
        expect(parseCalcPrefs({ strategy: 'sure', showSteps: false })).toEqual({ strategy: 'sure', showSteps: false });
        const store = new Map<string, string>([[CALC_PREFS_KEY, '{壞掉的 JSON']]);
        vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
        expect(loadCalcPrefs()).toEqual(DEFAULT_CALC_PREFS);
        expect(DEFAULT_CALC_PREFS.strategy).toBe('sure6');
    });
});

describe('持有實例與庫存', () => {
    it('裝在艦上或基地航空隊的實例算使用中；locked 依封包，未帶時沿用', () => {
        const state = makeState([[TEN_CM, 0, 1], [TEN_CM, 0]]);
        const ship = [...state.ships.values()][0];
        state.ships.set(ship.api_id, { ...ship, api_slot: [800002, -1, -1, -1, -1] });
        const { list, holder } = calcInstances(state);
        expect(list.find(i => i.id === 800001)).toMatchObject({ locked: true, inUse: false });
        expect(list.find(i => i.id === 800002)).toMatchObject({ locked: false, inUse: true });
        expect(holder.get(800002)).toBe(state.shipName(Number(ship.api_ship_id)));
    });
});

describe('目標選擇器的路線排序', () => {
    it('持有流星改 ★6 與流星 ★0：流星改(熟練) 第一條走流星改、剩 5 次，採用後以 ★6 本體試算', () => {
        const state = makeState([[RYUSEI_KAI, 6], [RYUSEI, 0]]);
        const inst = calcInstances(state).list;
        const ranked = rankedRoutesFor(state, SKILLED, inst);
        expect(ranked[0].route).toEqual({ start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] });
        expect(ranked[0]).toMatchObject({ ops: 5, badge: 'closest' });
        const sel = emptyCalcSel();
        applyRoute(state, sel, ranked[0].route, inst);
        const view = evaluateCalc(state, sel, 'sure6', inst);
        expect(view.kind === 'ok' && view.bodyLevel).toBe(6);
    });

    it('全未持有：流星改路線第一（從頭取得最短），假設流星改(熟練) 直接升星排最後', () => {
        const state = makeState([]);
        const ranked = rankedRoutesFor(state, SKILLED, calcInstances(state).list);
        expect(ranked.map(r => r.route.start)).toEqual([RYUSEI_KAI, RYUSEI, SKILLED]);
        expect(ranked[0].badge).toBe('fromScratch');
        expect(ranked[2].route.hops).toEqual([]);
    });

    it('關鍵字先列目標名稱命中，再列只命中前身的目標；分類計數不重複', () => {
        const state = makeState([]);
        const inst = calcInstances(state).list;
        const ranked = new Map([SKILLED, RYUSEI_KAI, RYUSEI, 343].map(g => [g, rankedRoutesFor(state, g, inst)]));
        const list = targetPickerList(state, ranked, { query: '流星', cat: 'all', sub: null }, null);
        expect(list.entries.every(e => !e.byPredecessor)).toBe(true);
        const byPred = targetPickerList(state, ranked, { query: '#18', cat: 'all', sub: null }, null);
        expect(byPred.entries[0]).toMatchObject({ gear: RYUSEI, byPredecessor: false });
        expect(byPred.entries.slice(1).every(e => e.byPredecessor)).toBe(true);
        expect(byPred.counts.get('carrierAir')).toBe(byPred.entries.length);
    });

    it('起點選擇器的情境分類只列可通往目前目標的起點', () => {
        const state = makeState([[RYUSEI, 3]]);
        const list = startPickerList(state, calcInstances(state).list, { query: '', cat: 'ctx', sub: null }, SKILLED);
        expect(list.entries.map(e => e.gear).sort((a, b) => a - b)).toEqual([RYUSEI, RYUSEI_KAI, SKILLED]);
        expect(list.entries.find(e => e.gear === RYUSEI)).toMatchObject({ held: 1, best: 3 });
    });
});

describe('預設本體與切換', () => {
    it('捷徑：上限 ★10、持有 ★MAX／★6／★0 時選 ★6（直接升星剩 4 步）', () => {
        const state = makeState([[TEN_CM, 10], [TEN_CM, 6], [TEN_CM, 0]]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        expect(applyShortcut(state, sel, TEN_CM, inst)).toBe(true);
        const view = evaluateCalc(state, sel, 'sure6', inst);
        expect(view.kind === 'ok' && [view.bodyLevel, view.end]).toEqual([6, 10]);
    });

    it('全數達上限：取最高者並顯示達標', () => {
        const state = makeState([[TEN_CM, 10]]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyShortcut(state, sel, TEN_CM, inst);
        const view = evaluateCalc(state, sel, 'sure6', inst);
        expect(view.kind === 'ok' && view.cost.status === 'ok' && view.cost.reached).toBe(true);
    });

    it('未持有：假設 ★0，缺口表列起始本體缺口且不判為達標', () => {
        const state = makeState([]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyShortcut(state, sel, SKILLED, inst);
        sel.endStar = 0;
        const view = evaluateCalc(state, sel, 'sure6', inst);
        if (view.kind !== 'ok' || view.cost.status !== 'ok') throw new Error('應可試算');
        expect(view.cost.startBody?.status).toBe('short');
        expect(view.cost.reached).toBe(false);
        expect(view.shortCount).toBeGreaterThan(0);
    });

    it('自動本體在目標改為更新取得時改用 ★MAX；手動指定的本體保留', () => {
        const state = makeState([[RYUSEI_KAI, 10], [RYUSEI_KAI, 6]]);
        const inst = calcInstances(state).list;
        const upgrade = { start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] };
        const auto = emptyCalcSel();
        applyShortcut(state, auto, RYUSEI_KAI, inst);
        expect(auto.body).toEqual({ kind: 'held', id: 800002 });
        applyRoute(state, auto, upgrade, inst);
        expect(auto.body).toEqual({ kind: 'held', id: 800001 });
        const manual = emptyCalcSel();
        applyShortcut(state, manual, RYUSEI_KAI, inst);
        manual.bodySource = 'manual';
        applyRoute(state, manual, upgrade, inst);
        expect(manual.body).toEqual({ kind: 'held', id: 800002 });
    });

    it('裝備庫晚載入只補選一次並保留自訂終點；手動指定後不重挑', () => {
        const state = makeState(null);
        const sel = emptyCalcSel();
        applyShortcut(state, sel, TEN_CM, calcInstances(state).list);
        expect(sel).toMatchObject({ awaiting: true, body: { kind: 'assumed', level: 0 }, bodyReason: 'inventoryUnknown' });
        sel.endStar = 8;
        const manual = emptyCalcSel();
        applyShortcut(state, manual, TEN_CM, calcInstances(state).list);
        manual.bodySource = 'manual';
        state.applyEvent('api_get_member/slot_item', { api_slot_item: [{ api_id: 1, api_slotitem_id: TEN_CM, api_level: 4, api_alv: 0, api_locked: 0 }] });
        const inst = calcInstances(state).list;
        expect(onInventoryLoaded(state, sel, inst)).toBe(true);
        expect(sel).toMatchObject({ awaiting: false, body: { kind: 'held', id: 1 }, endStar: 8 });
        expect(onInventoryLoaded(state, sel, inst)).toBe(false);
        expect(onInventoryLoaded(state, manual, inst)).toBe(false);
        expect(manual.body).toEqual({ kind: 'assumed', level: 0 });
    });

    it('確認前實例失效：要求重選，不自動換綁', () => {
        const state = makeState([[TEN_CM, 3]]);
        const sel = emptyCalcSel();
        applyShortcut(state, sel, TEN_CM, calcInstances(state).list);
        state.slotItems.delete(800001);
        expect(evaluateCalc(state, sel, 'sure6', calcInstances(state).list).kind).toBe('gone');
    });

    it('持有本體在遊戲內更新後仍在路線上：從現況接著算', () => {
        const state = makeState([[RYUSEI_KAI, 10]]);
        const sel = emptyCalcSel();
        applyRoute(state, sel, { start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] }, calcInstances(state).list);
        state.slotItems.set(800001, { mst: SKILLED, level: 0, alv: 0, locked: false });
        const view = evaluateCalc(state, sel, 'sure6', calcInstances(state).list);
        expect(view.kind === 'ok' && view.route).toEqual({ start: SKILLED, hops: [] });
    });

    it('假設本體與同型消耗材料共用持有件數：只有一門未鎖定 10cm ★0、假設本體 ★0 → ★1 時不得兩列皆足夠', () => {
        const state = makeState([[TEN_CM, 0]]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyShortcut(state, sel, TEN_CM, inst);
        sel.body = { kind: 'assumed', level: 0 };
        sel.bodySource = 'manual';
        sel.endStar = 1;
        const view = evaluateCalc(state, sel, 'sure6', inst);
        if (view.kind !== 'ok' || view.cost.status !== 'ok') throw new Error('應可試算');
        const gearRow = view.rows.find(row => row.key === `s:${TEN_CM}`)!;
        expect([view.cost.startBody?.status, gearRow.status]).not.toEqual(['enough', 'enough']);
    });
});

describe('網址的一次性 gear 參數', () => {
    it('讀一次就從網址移除，保留其他參數；無效編號回 null', () => {
        const loc = { pathname: '/overview.html', search: '', hash: '#/factory?sub=calc&gear=52' };
        vi.stubGlobal('location', loc);
        vi.stubGlobal('history', { replaceState: (_s: unknown, _t: string, url: string) => { loc.hash = url.slice(url.indexOf('#')); } });
        expect(takeGearParam()).toBe(52);
        expect(loc.hash).toBe('#/factory?sub=calc');
        expect(takeGearParam()).toBeNull();
        loc.hash = '#/factory?sub=calc&gear=abc';
        expect(takeGearParam()).toBeNull();
        expect(loc.hash).toBe('#/factory?sub=calc');
    });
});

// ---------------------------------------------------------------------------
// DOM：linkedom
// ---------------------------------------------------------------------------

function mountDom(hash: string) {
    const { document, window } = parseHTML('<!doctype html><html><body><div id="content"><div id="host"></div></div></body></html>');
    const loc = { pathname: '/overview.html', search: '', hash };
    const store = new Map<string, string>();
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('location', loc);
    vi.stubGlobal('history', { replaceState: (_s: unknown, _t: string, url: string) => { loc.hash = url.slice(url.indexOf('#')); } });
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    vi.stubGlobal('CustomEvent', window.CustomEvent);
    vi.stubGlobal('Event', window.Event);
    return { document, window, loc, store, host: document.getElementById('host') as unknown as HTMLElement };
}

function makeCtx(state: GameState) {
    const listeners: ((paths: readonly string[]) => void)[] = [];
    const ctx: SectionContext = { state, rerender() { }, async reloadState() { }, onStateChange: l => { listeners.push(l); } };
    return { ctx, fire: () => listeners.forEach(l => l([])) };
}

const change = (node: HTMLElement) => node.dispatchEvent(new Event('change', { bubbles: true }));

describe('試算子頁的 DOM', () => {
    it('網址帶 gear 直接試算並移除參數；同一份 state 重繪（切語言）保留選擇', async () => {
        const { host, loc } = mountDom('#/factory?sub=calc&gear=52');
        const state = makeState([[RYUSEI_KAI, 6]]);
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        expect(loc.hash).toBe('#/factory?sub=calc');
        expect(host.querySelector('.ac-start')!.textContent).toContain(state.gearName(RYUSEI_KAI));
        host.innerHTML = '';
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        expect(host.querySelector('.ac-start')!.textContent).toContain(state.gearName(RYUSEI_KAI));
    });

    it('封包更新不重建控制項：星級與策略選單、選擇器的對話框與查詢都保留', async () => {
        const { host } = mountDom('#/factory?sub=calc&gear=52');
        const state = makeState([[RYUSEI_KAI, 6], [RYUSEI, 0]]);
        const { ctx, fire } = makeCtx(state);
        await akashiCalcSection.render(host, ctx);
        const end = host.querySelector<HTMLSelectElement>('.ac-end')!;
        const strategy = host.querySelector<HTMLSelectElement>('.ac-strategy')!;
        const start = host.querySelector<HTMLButtonElement>('.ac-start')!;
        for (const option of strategy.options) option.selected = option.value === 'sure';
        change(strategy);
        host.querySelector<HTMLButtonElement>('.ac-target')!.click();
        const dlg = host.querySelector<HTMLElement>('.ac-dlg')!;
        const search = dlg.querySelector<HTMLInputElement>('.ac-dlg-search')!;
        search.value = '熟練';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const optionsBefore = dlg.querySelectorAll('[role="option"]').length;
        state.applyEvent('api_get_member/slot_item', { api_slot_item: [{ api_id: 1, api_slotitem_id: RYUSEI_KAI, api_level: 8, api_alv: 0, api_locked: 0 }] });
        fire();
        expect(host.querySelector('.ac-end')).toBe(end);
        expect(host.querySelector('.ac-strategy')).toBe(strategy);
        expect(strategy.value).toBe('sure');
        expect(host.querySelector('.ac-start')).toBe(start);
        expect(host.querySelector('.ac-dlg')).toBe(dlg);
        expect(dlg.querySelector<HTMLInputElement>('.ac-dlg-search')!.value).toBe('熟練');
        expect(dlg.querySelectorAll('[role="option"]').length).toBe(optionsBefore);
    });

    it('關閉「顯示步驟」仍能在右欄回答二番艦提問，選定後才出現合計', async () => {
        const { host } = mountDom('#/factory?sub=calc&gear=121');
        const state = makeState([[TYPE94, 6], [TEN_CM, 0], [10, 0]]);
        for (const [i, mst] of [330, 428].entries()) state.ships.set(990001 + i, { api_id: 990001 + i, api_ship_id: mst, api_slot: [], api_slot_ex: 0 });
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        const toggle = host.querySelector<HTMLInputElement>('.ac-show-steps')!;
        toggle.checked = false;
        change(toggle);
        expect(host.querySelector('.ac-cols')!.classList.contains('ac-nosteps')).toBe(true);
        expect(host.querySelectorAll('.ac-q-opt')).toHaveLength(2);
        expect(host.querySelector('.ac-side-body table')).toBeNull();
        host.querySelector<HTMLButtonElement>('.ac-q-opt')!.click();
        expect(host.querySelector('.ac-side-body table')).not.toBeNull();
        expect(host.querySelector('.ac-reopen')).not.toBeNull();
    });
});

describe('工廠的日程捷徑', () => {
    it('連續從日程帶入兩件不同裝備都切到試算；網址只用 replaceState，不帶 gear', async () => {
        const { host, loc, store } = mountDom('#/factory?sub=improve');
        const state = makeState([[RYUSEI_KAI, 6], [TYPE94, 3]]);
        const { ctx } = makeCtx(state);
        await factorySection.render(host, ctx);
        const page = (key: string) => host.querySelector<HTMLElement>(`#fa-page-${key}`)!;
        const shortcut = async (gear: number) => {
            page('improve').dispatchEvent(new CustomEvent(CALC_SHORTCUT_EVENT, { bubbles: true, cancelable: true, detail: { gear } }));
            await vi.waitFor(() => expect(page('calc').hidden).toBe(false));
            await new Promise(resolve => setTimeout(resolve, 0));
        };
        await shortcut(RYUSEI_KAI);
        expect(loc.hash).toBe('#/factory?sub=calc');
        expect(store.get('kc-factory-view')).toBe('"calc"');
        expect(page('calc').querySelector('.ac-start')!.textContent).toContain(state.gearName(RYUSEI_KAI));
        const endSelect = page('calc').querySelector('.ac-end');
        host.querySelector<HTMLButtonElement>('.fa-tab[data-sub="improve"]')!.click();
        await vi.waitFor(() => expect(page('improve').hidden).toBe(false));
        await shortcut(TYPE94);
        expect(page('calc').querySelector('.ac-start')!.textContent).toContain(state.gearName(TYPE94));
        // 子頁只 render 一次：第二次捷徑沿用同一組控制項
        expect(page('calc').querySelector('.ac-end')).toBe(endSelect);
        expect(page('calc').querySelector<HTMLSelectElement>('.ac-end')!.value).toBe('10');
    });

    it('日程的試算鈕放在裝備格內、帶動作與裝備名，不觸發釘選', async () => {
        const { host } = mountDom('#/factory?sub=improve');
        const state = makeState([[RYUSEI_KAI, 6]]);
        const { improvePlanHtml, defaultOptions } = await import('../entrypoints/overview/sections/improve-plan');
        // 不限曜日：預設只列當天日本時間可改修的裝備，流星改不是每天都有
        const now = Date.UTC(2026, 11, 14);
        const opts = { ...defaultOptions(now), day: 'all' as const, scope: 'all' as const, query: '流星改' };
        host.innerHTML = improvePlanHtml(state, now, [], opts, []);
        const btn = host.querySelector<HTMLButtonElement>(`.ip-calc[data-calc="${RYUSEI_KAI}"]`);
        expect(btn).not.toBeNull();
        expect(btn!.closest('.ip-gear')).not.toBeNull();
        expect(btn!.getAttribute('aria-label')).toContain(state.gearName(RYUSEI_KAI));
        expect(btn!.hasAttribute('data-pin')).toBe(false);
        expect(host.querySelector('thead tr')!.children).toHaveLength(8);
    });
});

describe('自動本體依目的重挑', () => {
    it('autoPickBody 依路線目的決定（直接升星與更新取得互換）', () => {
        const state = makeState([[RYUSEI_KAI, 10], [RYUSEI_KAI, 6]]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        sel.route = { start: RYUSEI_KAI, hops: [] };
        autoPickBody(state, sel, inst);
        expect(sel.bodyReason).toBe('belowCap');
        sel.route = { start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] };
        autoPickBody(state, sel, inst);
        expect(sel).toMatchObject({ body: { kind: 'held', id: 800001 }, bodyReason: 'highest' });
    });
});

describe('選擇器頂列快速篩選', () => {
    it('只看持有、釘選與關鍵字、大類取交集，分類計數一併反映', () => {
        const state = makeState([[RYUSEI, 3], [TEN_CM, 0, 1]]);
        const inst = calcInstances(state).list;
        const held = new Set(inst.map(item => item.mst));
        const all = startPickerList(state, inst, { query: '', cat: 'all', sub: null }, null);
        const owned = startPickerList(state, inst, { query: '', cat: 'all', sub: null, held }, null);
        expect(owned.entries.map(e => e.gear).sort((a, b) => a - b)).toEqual([TEN_CM, RYUSEI]);
        expect(owned.counts.get('all')).toBe(2);
        expect(owned.counts.get('carrierAir')).toBe(1);
        expect(all.counts.get('all')!).toBeGreaterThan(2);
        // 關鍵字＋持有＋釘選：只剩同時符合三者的
        const pins = new Set([RYUSEI, RYUSEI_KAI]);
        const both = startPickerList(state, inst, { query: '流星', cat: 'all', sub: null, held, pins }, null);
        expect(both.entries.map(e => e.gear)).toEqual([RYUSEI]);
        // 目前分類零命中但其他分類有：counts.all 給「改搜全部」用
        const zero = startPickerList(state, inst, { query: '', cat: 'carrierAir', sub: null, held: new Set([TEN_CM]) }, null);
        expect(zero.entries).toEqual([]);
        expect(zero.counts.get('all')).toBe(1);
    });

    it('目標選擇器：目標已持有或任一路線起點已持有即保留；釘選比對目標或路線起點', () => {
        const state = makeState([[RYUSEI, 0]]);
        const inst = calcInstances(state).list;
        const ranked = new Map([SKILLED, RYUSEI_KAI, TEN_CM].map(g => [g, rankedRoutesFor(state, g, inst)]));
        const held = targetPickerList(state, ranked, { query: '', cat: 'all', sub: null, held: new Set([RYUSEI]) }, null);
        expect(held.entries.map(e => e.gear).sort((a, b) => a - b)).toEqual([RYUSEI_KAI, SKILLED].sort((a, b) => a - b));
        expect(held.counts.get('all')).toBe(2);
        const pinned = targetPickerList(state, ranked, { query: '', cat: 'all', sub: null, pins: new Set([TEN_CM]) }, null);
        expect(pinned.entries.map(e => e.gear)).toEqual([TEN_CM]);
    });

    it('裝備庫未載入時「只看持有」停用；沒有釘選時「釘選」停用；有釘選時可切換並篩選', async () => {
        const { host } = mountDom('#/factory?sub=calc&gear=3');
        await akashiCalcSection.render(host, makeCtx(makeState(null)).ctx);
        host.querySelector<HTMLButtonElement>('.ac-target')!.click();
        let dlg = host.querySelector<HTMLElement>('.ac-dlg')!;
        expect(dlg.querySelector<HTMLButtonElement>('.ac-dlg-held')!.disabled).toBe(true);
        expect(dlg.querySelector<HTMLButtonElement>('.ac-dlg-pins')!.disabled).toBe(true);
        expect(dlg.querySelector('.ac-dlg-pins')!.getAttribute('title')).toBeTruthy();
        dlg.querySelector<HTMLButtonElement>('.ac-dlg-close')!.click();

        const { host: host2, store } = mountDom('#/factory?sub=calc&gear=3');
        store.set('kc-improve-pins', JSON.stringify([RYUSEI_KAI]));
        await akashiCalcSection.render(host2, makeCtx(makeState([[TEN_CM, 0]])).ctx);
        host2.querySelector<HTMLButtonElement>('.ac-start')!.click();
        dlg = host2.querySelector<HTMLElement>('.ac-dlg')!;
        const pinBtn = dlg.querySelector<HTMLButtonElement>('.ac-dlg-pins')!;
        expect(dlg.querySelector<HTMLButtonElement>('.ac-dlg-held')!.disabled).toBe(false);
        expect(pinBtn.disabled).toBe(false);
        expect(pinBtn.querySelector('svg')).not.toBeNull();
        dlg.querySelector<HTMLButtonElement>('.ac-dlg-cat[data-cat="all"]')!.click();
        pinBtn.click();
        expect(pinBtn.getAttribute('aria-pressed')).toBe('true');
        expect([...dlg.querySelectorAll('[role="option"]')].map(opt => opt.id.split('-s-')[1])).toEqual([String(RYUSEI_KAI)]);
        pinBtn.click();
        expect(dlg.querySelectorAll('[role="option"]').length).toBeGreaterThan(1);
    });
});

describe('起點選擇器的兩組與切換', () => {
    it('可通往目前目標的起點排在前面並標記；沒有目前目標時不分組', () => {
        const state = makeState([[RYUSEI, 3]]);
        const inst = calcInstances(state).list;
        const list = startPickerList(state, inst, { query: '', cat: 'carrierAir', sub: null }, SKILLED);
        const firstOther = list.entries.findIndex(e => !e.toTarget);
        expect(list.entries.slice(0, firstOther).map(e => e.gear).sort((a, b) => a - b)).toEqual([RYUSEI, RYUSEI_KAI, SKILLED]);
        expect(list.entries.slice(firstOther).every(e => !e.toTarget)).toBe(true);
        expect(startPickerList(state, inst, { query: '', cat: 'all', sub: null }, null).entries.every(e => !e.toTarget)).toBe(true);
    });

    it('第一組保留目標與合法星級；第二組重設目標並改至該型上限', () => {
        const state = makeState([[RYUSEI, 0]]);
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyRoute(state, sel, { start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] }, inst);
        sel.endStar = 4;
        const toTarget = planStartSwitch(state, sel, RYUSEI, inst);
        expect(toTarget).toMatchObject({ kind: 'toTarget', adjust: false, end: 4 });
        applyStartSwitch(state, sel, RYUSEI, toTarget, inst);
        expect(sel.route!.start).toBe(RYUSEI);
        expect(sel.route!.hops.at(-1)!.to).toBe(SKILLED);
        expect(sel.endStar).toBe(4);
        const other = planStartSwitch(state, sel, TEN_CM, inst);
        expect(other).toEqual({ kind: 'other' });
        applyStartSwitch(state, sel, TEN_CM, other, inst);
        expect(sel.route).toEqual({ start: TEN_CM, hops: [] });
        expect(sel.endStar).toBe(10);
        expect(planStartSwitch(state, sel, TEN_CM, inst)).toEqual({ kind: 'same' });
    });

    it('新起點高於原目標星級：先確認；未確認不套用，取消保留原試算，確認後才調整', async () => {
        const { host } = mountDom('#/factory?sub=calc&gear=52');
        const state = makeState([[RYUSEI_KAI, 6], [SKILLED, 4]]);
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        host.querySelector<HTMLButtonElement>(`.ac-up[data-to="${SKILLED}"]`)!.click();
        const startText = () => host.querySelector('.ac-start')!.textContent;
        expect(startText()).toContain(state.gearName(RYUSEI_KAI));
        // linkedom 的 select.value 讀不到選取值，改看星級選單的下限與「已高於目標」提示
        const endLow = () => host.querySelector<HTMLSelectElement>('.ac-end')!.options[0].value;
        const aboveEnd = () => host.querySelector('.ac-route-line')!.textContent!.includes(t('ov.acAboveEnd', { n: '★4', end: '★0' }));
        expect(endLow()).toBe('0');
        const open = () => {
            host.querySelector<HTMLButtonElement>('.ac-start')!.click();
            const dlg = host.querySelector<HTMLElement>('.ac-dlg')!;
            dlg.querySelector<HTMLButtonElement>('.ac-dlg-cat[data-cat="all"]')!.click();
            return dlg;
        };
        let dlg = open();
        expect([...dlg.querySelectorAll('.ac-dlg-grp-h')].map(h => h.textContent)).toHaveLength(2);
        dlg.querySelector<HTMLElement>(`[role="option"][id$="-s-${SKILLED}"]`)!.click();
        const confirm = dlg.querySelector<HTMLElement>('.ac-dlg-confirm')!;
        expect(confirm.hidden).toBe(false);
        expect(confirm.textContent).toContain('★4');
        expect(host.querySelector('.ac-dlg')).toBe(dlg);
        expect(startText()).toContain(state.gearName(RYUSEI_KAI));
        dlg.querySelector<HTMLButtonElement>('.ac-dlg-confirm-no')!.click();
        expect(confirm.hidden).toBe(true);
        dlg.querySelector<HTMLButtonElement>('.ac-dlg-close')!.click();
        expect(host.querySelector('.ac-dlg')).toBeNull();
        expect(startText()).toContain(state.gearName(RYUSEI_KAI));
        expect(endLow()).toBe('0');

        dlg = open();
        dlg.querySelector<HTMLElement>(`[role="option"][id$="-s-${SKILLED}"]`)!.click();
        dlg.querySelector<HTMLButtonElement>('.ac-dlg-confirm-ok')!.click();
        expect(host.querySelector('.ac-dlg')).toBeNull();
        expect(startText()).toContain(state.gearName(SKILLED));
        expect(endLow()).toBe('4');
        expect(aboveEnd()).toBe(false);
    });

    it('沒有衝突時直接套用，不顯示確認', async () => {
        const { host } = mountDom('#/factory?sub=calc&gear=52');
        const state = makeState([[RYUSEI_KAI, 6], [RYUSEI, 0]]);
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        host.querySelector<HTMLButtonElement>(`.ac-up[data-to="${SKILLED}"]`)!.click();
        host.querySelector<HTMLButtonElement>('.ac-start')!.click();
        const dlg = host.querySelector<HTMLElement>('.ac-dlg')!;
        dlg.querySelector<HTMLElement>(`[role="option"][id$="-s-${RYUSEI}"]`)!.click();
        expect(host.querySelector('.ac-dlg')).toBeNull();
        expect(host.querySelector('.ac-start')!.textContent).toContain(state.gearName(RYUSEI));
    });
});

// ---------------------------------------------------------------------------
// 一層自製（第二期）
// ---------------------------------------------------------------------------

/** 流星改(友永隊) ★6 直接升到 ★MAX 每步吃 1 件流星改(熟練)：只有 3 件未鎖定 ★0，主線缺 1。 */
const makeCaseItems = (): Item[] => [[KAI_TOMONAGA, 6], [SKILLED, 0], [SKILLED, 0], [SKILLED, 0]];

describe('自製選擇 sel.make', () => {
    it('換路線清空、同路線保留；日程捷徑清空', () => {
        const state = makeState(makeCaseItems());
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyShortcut(state, sel, KAI_TOMONAGA, inst);
        sel.make.set(SKILLED, RYUSEI_KAI);
        expect(applyRoute(state, sel, { start: KAI_TOMONAGA, hops: [] }, inst)).toBe(false);
        expect([...sel.make]).toEqual([[SKILLED, RYUSEI_KAI]]);
        expect(applyRoute(state, sel, { start: RYUSEI_KAI, hops: [{ to: SKILLED, star: 0 }] }, inst)).toBe(true);
        expect(sel.make.size).toBe(0);
        sel.make.set(SKILLED, RYUSEI_KAI);
        expect(applyShortcut(state, sel, TEN_CM, inst)).toBe(true);
        expect(sel.make.size).toBe(0);
    });

    it('evaluateCalc 以合併列與計數：選自製後 466 待製作、不再算缺口，追加資材併入需求', () => {
        const state = makeState(makeCaseItems());
        const inst = calcInstances(state).list;
        const sel = emptyCalcSel();
        applyShortcut(state, sel, KAI_TOMONAGA, inst);
        const before = evaluateCalc(state, sel, 'sure6', inst);
        if (before.kind !== 'ok') throw new Error('應可試算');
        expect(before.rows.find(row => row.key === `s:${SKILLED}`)).toMatchObject({ status: 'short', gap: 1 });
        expect([...before.makeOptions.get(SKILLED)!.map(r => r.start)]).toEqual([RYUSEI_KAI]);
        expect(calcCountText(before)).not.toContain(t('ov.acCountMake', { n: 1 }));

        sel.make.set(SKILLED, RYUSEI_KAI);
        const after = evaluateCalc(state, sel, 'sure6', inst);
        if (after.kind !== 'ok') throw new Error('應可試算');
        expect(after.rows.find(row => row.key === `s:${SKILLED}`)).toMatchObject({ status: 'make', make: 1, gap: 0 });
        expect(after.rows.find(row => row.key === 'm:7')).toMatchObject({ made: 88 });
        expect(after.rows.find(row => row.key === 'm:8')).toMatchObject({ made: 49 });
        expect(after.shortCount).toBe(after.rows.filter(row => row.status === 'short').length);
        expect(calcCountText(after)).toContain(t('ov.acCountMake', { n: 1 }));
        // 撤回後與選擇前完全一致
        sel.make.clear();
        const back = evaluateCalc(state, sel, 'sure6', inst);
        expect(back.kind === 'ok' && back.rows).toEqual(before.rows);
    });
});

describe('自製的 DOM', () => {
    const picked = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(`.ac-make-opt[data-gear="${SKILLED}"][data-start="${RYUSEI_KAI}"]`)!;
    const direct = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(`.ac-make-opt[data-gear="${SKILLED}"][data-start="0"]`)!;

    it('按鈕 aria-pressed、待製作標籤與撤回；局部重繪不重建控制項', async () => {
        const { host } = mountDom(`#/factory?sub=calc&gear=${KAI_TOMONAGA}`);
        const state = makeState(makeCaseItems());
        await akashiCalcSection.render(host, makeCtx(state).ctx);
        const strategy = host.querySelector('.ac-strategy');
        expect(direct(host).getAttribute('aria-pressed')).toBe('true');
        expect(picked(host).getAttribute('aria-pressed')).toBe('false');
        expect(host.querySelector('.ac-make-tag')).toBeNull();
        expect(host.querySelector('.ac-make-plan')).toBeNull();

        picked(host).click();
        expect(picked(host).getAttribute('aria-pressed')).toBe('true');
        expect(direct(host).getAttribute('aria-pressed')).toBe('false');
        expect(host.querySelector('.ac-make-tag')!.textContent).toBe(t('ov.acMakeTag', { n: 1 }));
        // 待製作的列不顯示 ✓
        const row = picked(host).closest('tr')!;
        expect(row.querySelector('.gl-enough')).toBeNull();
        expect(host.querySelector('.ac-side-body')!.textContent).toContain(t('ov.acMakeSplit', { a: 72, b: 88 }));
        expect(host.querySelector('.ac-make-head')!.textContent).toContain(state.gearName(SKILLED));
        expect(host.querySelector('.ac-strategy')).toBe(strategy);

        // 「只看缺口」時待製作的列仍顯示
        const only = host.querySelector<HTMLInputElement>('.ac-short')!;
        only.checked = true;
        change(only);
        expect(picked(host)).not.toBeNull();

        direct(host).click();
        expect(host.querySelector('.ac-make-tag')).toBeNull();
        expect(host.querySelector('.ac-make-plan')).toBeNull();
        expect(direct(host).getAttribute('aria-pressed')).toBe('true');
    });

    it('單件明細的展開狀態以成品型號記住，重繪後保留；收合不改計算', async () => {
        const { host, window } = mountDom(`#/factory?sub=calc&gear=${KAI_TOMONAGA}`);
        const state = makeState(makeCaseItems());
        const { ctx, fire } = makeCtx(state);
        await akashiCalcSection.render(host, ctx);
        picked(host).click();
        const details = () => host.querySelector<HTMLDetailsElement>('.ac-make-detail')!;
        const need = () => host.querySelector('.ac-side-body tbody tr td.gl-num')!.textContent;
        const before = need();
        expect(details().hasAttribute('open')).toBe(false);
        // linkedom 的 details 沒有 open 屬性、toggle 也只走冒泡（瀏覽器靠捕獲階段）：測試補上 open 並以 bubbles 代替
        const toggle = (open: boolean) => {
            const node = details();
            if (open) node.setAttribute('open', ''); else node.removeAttribute('open');
            Object.defineProperty(node, 'open', { configurable: true, get: () => node.hasAttribute('open') });
            node.dispatchEvent(new window.Event('toggle', { bubbles: true }));
        };
        toggle(true);
        fire();
        expect(details().hasAttribute('open')).toBe(true);
        expect(need()).toBe(before);
        toggle(false);
        fire();
        expect(details().hasAttribute('open')).toBe(false);
    });
});
