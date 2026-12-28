// 工廠分頁的「今日改修」子頁：玩家持有的裝備裡，今天（日本時間 0 點換表）能改修者與可用的改修秘書艦。
// 方案 A4：標頭下方固定 10 顆圖示分類鈕（釘選＋9 大類），單選篩選、再點取消；搜尋優先於大類。
// 主清單只放「現在就動得了」的裝備（明石單獨，或持有至少一艘可用的改修秘書艦）；需要未持有改修秘書艦的
// 收進清單下方的 <details>。查表邏輯全在 utils/akashi-schedule.ts（純函式），本檔只負責 HTML 與子分頁切換。
//
// 重繪（design-guidelines §4.2）：標頭、分類鈕列（外殼只更新屬性與數字）、清單、底部各自只在內容改變時才動 DOM，
// 清單的捲動位置與 <details> 的展開狀態才不會被每秒的 tick 洗掉。
import type { GameState } from '@/utils/state';
import {
    AKASHI_CATEGORIES, akashiCategoryOf, groupByEquipType, sortByAkashiCategoryAndBook,
    type AkashiCategoryId,
} from '@/utils/akashi-categories';
import { akashiToday, akashiUnconfirmed, jstWeekday, type AkashiTodayRow } from '@/utils/akashi-schedule';
import {
    akashiCapHtml, akashiMaxedHtml, allHeldMaxedGears, currentHelperMasterId, groupHelpers, heldGearCounts,
    helperHoverName, ownedShipMasterIds,
} from '@/utils/akashi-owned';
import { esc, gearIconHtml, pinIconHtml } from '@/utils/html-escape';
import {
    IMPROVE_PINS_KEY, loadImprovePins, loadPanelImproveCat, saveImprovePins, savePanelImproveCat, toggleImprovePin,
} from '@/utils/improve-pins';
import { gearMatchesQuery } from '@/utils/name-search';
import { t } from '@/utils/ui-i18n';
import { setHtml } from '@/utils/safe-html';

/** 右側最多直接顯示幾艘改修秘書艦；其餘只收進 title，列高不因艦名多寡而變。 */
export const TODAY_HELPER_LIMIT = 3;

type SubPage = 'live' | 'today';
export type TodayFilter = 'all' | 'pinned' | AkashiCategoryId;
export interface TodayOpen { need?: boolean; unconfirmed?: boolean }
export interface TodayCatButton {
    id: 'pinned' | AkashiCategoryId;
    icon: number | null;
    count: number;
    active: boolean;
    disabled: boolean;
    title: string;
}
export interface TodayView {
    head: string;
    list: string;
    foot: string;
    effectiveFilter: TodayFilter;
    totalReady: number;
    buttons: TodayCatButton[];
}

/** 決定首次開啟今日改修時的檢視：有今天可改的釘選裝備 → 釘選；否則上次大類（有件數時）；否則全部。 */
export function resolveInitialTodayFilter(
    pinnedReady: number,
    savedCat: AkashiCategoryId | null,
    catCounts: ReadonlyMap<AkashiCategoryId, number>,
): TodayFilter {
    if (pinnedReady > 0) return 'pinned';
    if (savedCat && (catCounts.get(savedCat) ?? 0) > 0) return savedCat;
    return 'all';
}

/** 一列：左側圖釘＋圖示＋名稱＋全滿記號＋持有數，右側明石單獨徽章或改修秘書艦（目前二番艦以底線高亮）。only 為 owned 時只列持有的艦。 */
function rowHtml(
    state: GameState,
    row: AkashiTodayRow,
    only: 'owned' | 'all',
    pinned = false,
    currentHelper: number | null = null,
    allMaxed = false,
): string {
    const name = state.gearName(row.gearMst);
    const pinLabel = t(pinned ? 'ov.ipUnpin' : 'ov.ipPin');
    const pinBtn = `<button type="button" class="fac-t-pin${pinned ? ' on' : ''}" data-fpin="${row.gearMst}" aria-pressed="${pinned}" title="${esc(pinLabel)}" aria-label="${esc(pinLabel)}：${esc(name)}">${pinIconHtml('fac-t-pin-ico')}</button>`;
    // 全滿時已涵蓋上限資訊，不再並排顯示 ≤★N 避免窄面板壓縮裝備名；上限星數改寫在全滿標記 hover 內。
    const badgeHtml = allMaxed
        ? akashiMaxedHtml(state, row.gearMst, 'fac-t-maxed')
        : akashiCapHtml(state, row.gearMst, 'fac-t-cap');
    // 標記與持有數收進 .fac-t-gear，使 .fac-t-row 的 13.2px 欄距只隔離左側裝備欄與右側秘書艦欄（§4.1.2）。
    const left = `<span class="fac-t-gear" title="${esc(name)}">${pinBtn}${gearIconHtml(state.gearIconId(row.gearMst), '')}<span class="fac-t-name">${esc(name)}</span>${badgeHtml}<span class="fac-t-held">×${row.held}</span></span>`;
    const rowCls = allMaxed ? 'fac-t-row is-maxed' : 'fac-t-row';
    if (row.solo) return `<div class="${rowCls}">${left}<span class="fac-t-side"><span class="fac-solo" title="${esc(t('factory.todaySoloTitle'))}">${esc(t('factory.todaySolo'))}</span></span></div>`;
    const names = groupHelpers(row.helpers, only === 'owned' ? currentHelper : null)
        .filter(group => only === 'all' || group.owned)
        .map(group => ({
            text: state.shipName(group.shown),
            hover: helperHoverName(state, group.shown),
            owned: group.owned,
            current: group.current,
        }));
    const shown = names.slice(0, TODAY_HELPER_LIMIT);
    const more = names.length - shown.length;
    const titleNames = names.map(item => item.current ? t('factory.todayCurHelperTag', { name: item.hover }) : item.hover).join(t('ui.listSep'));
    const title = t('factory.todayHelperTitle', { names: titleNames });
    return `<div class="${rowCls}">${left}<span class="fac-t-side" title="${esc(title)}"><span class="fac-t-ships">${shown.map(item =>
        `<span class="fac-h${item.current ? ' cur' : item.owned ? '' : ' off'}"${item.current ? ` title="${esc(t('factory.todayCurHelperTag', { name: item.hover }))}"` : ''}>${esc(item.text)}</span>`).join('')}</span>${more > 0 ? `<span class="fac-more">+${more}</span>` : ''}</span></div>`;
}

function listWithSubheadsHtml(
    state: GameState,
    rows: readonly AkashiTodayRow[],
    only: 'owned' | 'all',
    splitByType: boolean,
    pinSet: ReadonlySet<number>,
    currentHelper: number | null,
    maxedSet: ReadonlySet<number>,
): string {
    const sortMaxedLast = (items: readonly AkashiTodayRow[]) =>
        [...items].sort((a, b) => Number(maxedSet.has(a.gearMst)) - Number(maxedSet.has(b.gearMst)));
    if (!splitByType) {
        return sortMaxedLast(rows).map(row => rowHtml(state, row, only, pinSet.has(row.gearMst), currentHelper, maxedSet.has(row.gearMst))).join('');
    }
    return groupByEquipType(rows, row => state.gearCatId(row.gearMst)).map(({ catId, items }) => {
        const label = state.gearCatName(catId);
        const head = label ? `<div class="fac-subhead">${esc(label)}</div>` : '';
        return head + sortMaxedLast(items).map(row => rowHtml(state, row, only, pinSet.has(row.gearMst), currentHelper, maxedSet.has(row.gearMst))).join('');
    }).join('');
}

/** 「今日改修」三塊的 HTML 與圖示分類鈕資料。now 以毫秒時間戳傳入，方便測試與預覽固定曜日。
 *  query 是裝備名搜尋（繁中／日文／英文）：搜尋中忽略目前大類、搜全部，鈕上件數改為各類命中數。 */
export function factoryTodayView(
    state: GameState,
    now: number,
    open: TodayOpen = {},
    query = '',
    filter: TodayFilter = 'all',
    pins: readonly number[] = [],
    savedCat: AkashiCategoryId | null = null,
): TodayView {
    const weekday = jstWeekday(now);
    const day = t(`factory.todayDay${weekday}`);
    const held = heldGearCounts(state);
    if (held.size === 0) {
        return {
            head: esc(day),
            list: `<div class="empty">${esc(t('factory.todayNoData'))}</div>`,
            foot: '',
            effectiveFilter: 'all',
            totalReady: 0,
            buttons: [],
        };
    }

    const searching = query.trim() !== '';
    const matches = (mst: number) => gearMatchesQuery(mst, query, state.gearNameJa(mst));
    const allToday = sortByAkashiCategoryAndBook(
        akashiToday(weekday, held, ownedShipMasterIds(state)),
        row => row.gearMst,
        row => state.gearCatId(row.gearMst),
        row => state.gearSortNo(row.gearMst),
    );
    const allReady = allToday.filter(row => row.solo || row.helpers.some(helper => helper.owned));
    const allBlocked = allToday.filter(row => !row.solo && !row.helpers.some(helper => helper.owned));

    const matchedReady = searching ? allReady.filter(row => matches(row.gearMst)) : allReady;
    const matchedBlocked = searching ? allBlocked.filter(row => matches(row.gearMst)) : allBlocked;
    const pinSet = new Set(pins);

    const catCounts = new Map<AkashiCategoryId, number>();
    for (const cat of AKASHI_CATEGORIES) catCounts.set(cat.id, 0);
    for (const row of matchedReady) {
        const cat = akashiCategoryOf(state.gearCatId(row.gearMst));
        catCounts.set(cat.id, (catCounts.get(cat.id) ?? 0) + 1);
    }
    const pinReadyCount = matchedReady.filter(row => pinSet.has(row.gearMst)).length;

    let effectiveFilter: TodayFilter = filter;
    if (searching) {
        effectiveFilter = 'all';
    } else if (effectiveFilter === 'pinned' && pinReadyCount === 0) {
        effectiveFilter = savedCat && (catCounts.get(savedCat) ?? 0) > 0 ? savedCat : 'all';
    } else if (effectiveFilter !== 'all' && effectiveFilter !== 'pinned' && (catCounts.get(effectiveFilter) ?? 0) === 0) {
        effectiveFilter = 'all';
    }

    const rowVisible = (row: AkashiTodayRow) => {
        if (searching || effectiveFilter === 'all') return true;
        if (effectiveFilter === 'pinned') return pinSet.has(row.gearMst);
        return akashiCategoryOf(state.gearCatId(row.gearMst)).id === effectiveFilter;
    };
    const ready = matchedReady.filter(rowVisible);
    const blocked = matchedBlocked.filter(rowVisible);

    const buttons: TodayCatButton[] = [
        (() => {
            const active = !searching && effectiveFilter === 'pinned';
            const title = pins.length === 0
                ? t('factory.todayPinEmpty')
                : pinReadyCount === 0
                    ? t('factory.todayPinNoneToday', { n: pins.length })
                    : t(active ? 'factory.todayPinTipActive' : 'factory.todayPinTip', { n: pinReadyCount });
            return { id: 'pinned', icon: null, count: pinReadyCount, active, disabled: pinReadyCount === 0, title };
        })(),
        ...AKASHI_CATEGORIES.map(cat => {
            const count = catCounts.get(cat.id) ?? 0;
            const active = !searching && effectiveFilter === cat.id;
            const catLabel = t(cat.labelKey);
            const title = t(active ? 'factory.todayCatTipActive' : 'factory.todayCatTip', { cat: catLabel, n: count });
            return { id: cat.id, icon: cat.icon, count, active, disabled: count === 0, title };
        }),
    ];

    const emptyText = t(searching ? 'factory.todayNoMatch' : blocked.length ? 'factory.todayNoneNow' : 'factory.todayNone');
    const unconfirmed = akashiUnconfirmed(held).filter(matches);
    const unconfirmedCount = unconfirmed.reduce((sum, mst) => sum + (held.get(mst) ?? 0), 0);

    const headText = searching
        ? t('factory.todayHeadMatch', { day, n: ready.length })
        : effectiveFilter === 'all'
            ? t('factory.todayHead', { day, n: ready.length })
            : t('factory.todayHeadCat', {
                day,
                cat: effectiveFilter === 'pinned' ? t('factory.todayPinLabel') : t(`akashi.cat.${effectiveFilter}`),
                n: ready.length,
                total: allReady.length,
            });

    const splitByType = effectiveFilter !== 'pinned';
    const currentHelper = currentHelperMasterId(state);
    const maxedSet = allHeldMaxedGears(state);
    return {
        head: esc(headText),
        list: (ready.length ? listWithSubheadsHtml(state, ready, 'owned', splitByType, pinSet, currentHelper, maxedSet) : `<div class="empty">${esc(emptyText)}</div>`)
            + (blocked.length ? `<details class="fac-need"${open.need ? ' open' : ''}><summary>${esc(t('factory.todayNeedHelper', { n: blocked.length }))}</summary>${listWithSubheadsHtml(state, blocked, 'all', splitByType, pinSet, currentHelper, maxedSet)}</details>` : ''),
        foot: unconfirmedCount ? `<details class="fac-unconfirmed"${open.unconfirmed ? ' open' : ''}><summary title="${esc(t('factory.todayUnconfirmedTitle'))}">${esc(t('factory.todayUnconfirmed', { n: unconfirmedCount }))}</summary><div class="fac-unconfirmed-list">${unconfirmed.map(mst =>
            `<span>${esc(state.gearName(mst))} ×${held.get(mst)}</span>`).join('')}</div></details>` : '',
        effectiveFilter,
        totalReady: allReady.length,
        buttons,
    };
}

/**
 * 掛上工廠分頁的子分頁（看板／今日改修）。回傳 render：看板內容仍由 main.ts 的 renderFactoryLive 畫，
 * 這裡只管子分頁列、顯示哪一頁，以及「今日改修」的內容。
 */
export function mountFactoryTabs(root: HTMLElement, state: GameState, now: () => number = Date.now) {
    const nav = root.querySelector<HTMLElement>('.fac-nav')!;
    const pages: Record<SubPage, HTMLElement> = {
        live: root.querySelector<HTMLElement>('#factory-page-live')!,
        today: root.querySelector<HTMLElement>('#factory-page-today')!,
    };
    const title = root.querySelector<HTMLElement>('.fac-today-title')!;
    const catBar = root.querySelector<HTMLElement>('#factory-cat-bar')!;
    const list = root.querySelector<HTMLElement>('.fac-today-list')!;
    const foot = root.querySelector<HTMLElement>('.fac-today-foot')!;
    // 搜尋框、放大鏡與圖示分類列都是外殼：不在每秒重畫的區塊內，輸入值、游標、焦點與展開狀態才不會被洗掉。
    const searchToggle = root.querySelector<HTMLButtonElement>('#factory-search-toggle')!;
    const searchRow = root.querySelector<HTMLElement>('#factory-search-row')!;
    const search = root.querySelector<HTMLInputElement>('#factory-search')!;
    let sub: SubPage = 'live';
    const open: TodayOpen = {};
    let pins = loadImprovePins();
    let savedCat = loadPanelImproveCat();
    let filter: TodayFilter | null = null;
    const painted = { nav: '', head: '', list: '', foot: '' };
    // 內容相同就不動 DOM：保住清單捲動位置，也不打斷 <details> 的互動。
    const paint = (el: HTMLElement, key: keyof typeof painted, html: string) => {
        if (painted[key] === html) return;
        painted[key] = html;
        setHtml(el, html);
    };
    const setAttr = (el: HTMLElement, name: string, value: string) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };

    // 圖示分類列只建一次 10 顆鈕，之後只就地更新數字、停用與選中屬性。
    setHtml(catBar, [
        `<button type="button" class="fac-cat-btn" data-cat="pinned" aria-pressed="false">${pinIconHtml('fac-cat-pin')}<span class="fac-cat-n">0</span></button>`,
        ...AKASHI_CATEGORIES.map(cat => {
            const glyph = cat.icon ? gearIconHtml(cat.icon) : '<span class="fac-cat-glyph" aria-hidden="true">⋯</span>';
            return `<button type="button" class="fac-cat-btn" data-cat="${cat.id}" aria-pressed="false">${glyph}<span class="fac-cat-n">0</span></button>`;
        }),
    ].join(''));
    const catButtons = new Map<string, HTMLButtonElement>(
        [...catBar.querySelectorAll<HTMLButtonElement>('[data-cat]')].map(btn => [btn.dataset.cat!, btn]),
    );

    const updateCatBar = (buttons: readonly TodayCatButton[]) => {
        catBar.hidden = buttons.length === 0;
        setAttr(catBar, 'aria-label', t('factory.todayCatBarLabel'));
        for (const info of buttons) {
            const btn = catButtons.get(info.id);
            if (!btn) continue;
            btn.disabled = info.disabled;
            btn.classList.toggle('wide', info.count >= 100);
            setAttr(btn, 'aria-pressed', String(info.active));
            setAttr(btn, 'title', info.title);
            setAttr(btn, 'aria-label', info.title);
            const num = btn.querySelector('.fac-cat-n')!;
            const text = String(info.count);
            if (num.textContent !== text) num.textContent = text;
        }
    };

    // 每秒計時器只為了在日本時間換日時換表；同一天內不必每秒重掃整座裝備庫。
    let paintedWeekday: number | null = null;
    function render(dayChangeOnly = false) {
        if (dayChangeOnly && (sub !== 'today' || paintedWeekday === jstWeekday(now()))) return;
        paint(nav, 'nav', (['live', 'today'] as const).map(key =>
            `<button type="button" data-fsub="${key}" role="tab" aria-selected="${key === sub}">${esc(t(key === 'live' ? 'factory.todayNavLive' : 'factory.todayNavToday'))}</button>`).join(''));
        for (const key of ['live', 'today'] as const) pages[key].hidden = key !== sub;
        // 搜尋只對「今日改修」有效，看板頁不顯示放大鏡。
        searchToggle.hidden = sub !== 'today';
        const label = t(searchRow.hidden ? 'factory.searchOpen' : 'factory.searchClose');
        setAttr(searchToggle, 'aria-label', label);
        setAttr(searchToggle, 'title', label);
        setAttr(searchToggle, 'aria-expanded', String(!searchRow.hidden));
        setAttr(search, 'placeholder', t('factory.searchPlaceholder'));
        setAttr(search, 'aria-label', t('factory.searchLabel'));
        if (sub !== 'today') return;

        const at = now();
        paintedWeekday = jstWeekday(at);
        if (filter === null) {
            const probe = factoryTodayView(state, at, open, '', 'all', pins, savedCat);
            if (probe.buttons.length > 0) {
                const pinBtn = probe.buttons.find(b => b.id === 'pinned');
                const catCounts = new Map<AkashiCategoryId, number>(
                    probe.buttons.filter((b): b is TodayCatButton & { id: AkashiCategoryId } => b.id !== 'pinned')
                        .map(b => [b.id, b.count]),
                );
                filter = resolveInitialTodayFilter(pinBtn?.count ?? 0, savedCat, catCounts);
            }
        }
        const view = factoryTodayView(state, at, open, search.value, filter ?? 'all', pins, savedCat);
        if (filter !== null && search.value.trim() === '' && view.buttons.length > 0) {
            filter = view.effectiveFilter;
        }
        updateCatBar(view.buttons);
        paint(title, 'head', view.head);
        const prevTop = list.scrollTop;
        paint(list, 'list', view.list);
        if (prevTop > 0 && list.scrollTop !== prevTop) list.scrollTop = prevTop;
        paint(foot, 'foot', view.foot);
    }
    // 搜尋列平時收起；收起即清空條件，避免看不見的篩選殘留（同道具搜尋列）。
    function setSearchOpen(wanted: boolean, focus = true) {
        searchRow.hidden = !wanted;
        if (!wanted) search.value = '';
        render();
        if (focus) (wanted ? search : searchToggle).focus();
    }
    searchToggle.addEventListener('click', () => setSearchOpen(searchRow.hidden));
    search.addEventListener('input', () => render());
    search.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        setSearchOpen(false);
    });
    catBar.addEventListener('click', event => {
        if (search.value.trim() !== '') return;
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-cat]');
        if (!button || button.disabled) return;
        const id = button.dataset.cat as 'pinned' | AkashiCategoryId;
        const current = filter ?? 'all';
        const next: TodayFilter = current === id ? 'all' : id;
        filter = next;
        if (id !== 'pinned') {
            savedCat = next === 'all' ? null : (next as AkashiCategoryId);
            savePanelImproveCat(savedCat);
        }
        list.scrollTop = 0;
        render();
    });
    list.addEventListener('click', event => {
        const pinBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('.fac-t-pin[data-fpin]');
        if (!pinBtn) return;
        const gearMst = Number(pinBtn.dataset.fpin);
        pins = toggleImprovePin(pins, gearMst);
        saveImprovePins(pins);
        render();
        list.querySelector<HTMLButtonElement>(`.fac-t-pin[data-fpin="${gearMst}"]`)?.focus({ preventScroll: true });
    });
    nav.addEventListener('click', event => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-fsub]');
        if (!button) return;
        sub = button.dataset.fsub as SubPage;
        // 離開「今日改修」時一併收起搜尋，回來不會帶著看不見的條件。
        if (sub !== 'today' && !searchRow.hidden) setSearchOpen(false, false);
        else render();
    });
    // toggle 不冒泡，用 capture 在容器上接；開合狀態記在這裡，內容重畫時才還得回來。
    // 已畫上的字串也跟著改 open 屬性，與 DOM 一致：否則下一秒的 tick 會因字串不同而整塊重寫，捲動位置與焦點就丟了。
    const syncOpen = (key: 'list' | 'foot', cls: string, isOpen: boolean) => {
        const shut = `<details class="${cls}">`, opened = `<details class="${cls}" open>`;
        painted[key] = painted[key].replace(isOpen ? shut : opened, isOpen ? opened : shut);
    };
    const remember = (event: Event) => {
        const details = event.target as HTMLDetailsElement;
        if (details.classList.contains('fac-need')) { open.need = details.open; syncOpen('list', 'fac-need', details.open); }
        else if (details.classList.contains('fac-unconfirmed')) { open.unconfirmed = details.open; syncOpen('foot', 'fac-unconfirmed', details.open); }
    };
    list.addEventListener('toggle', remember, true);
    foot.addEventListener('toggle', remember, true);
    window.addEventListener('storage', event => {
        if (event.key !== IMPROVE_PINS_KEY) return;
        pins = loadImprovePins();
        if (sub === 'today') render();
    });
    return render;
}
