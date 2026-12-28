// 鎮守府情報總括 —— 獨立分頁的控制器（scaffold）。
//
// 職責只有三件事：側欄導覽＋hash 路由、語言切換（重繪全頁）、主題切換（data-theme）。
// 各分區內容一概不管——見 sections/types.ts 的架構約定；分區逐項實作時不需要動本檔。
// 資料一律從 utils/db.ts（IndexedDB，擴充頁面同 origin 共享）讀取，與面板互不干擾。
import { t, getLang, LANGS } from '@/utils/ui-i18n';
import type { Lang } from '@/utils/gamedata-i18n';
import { initLang, persistLang, getTheme, applyTheme, persistTheme, onPrefsChange } from '@/utils/ui-prefs';
import { esc } from '@/utils/html-escape';
import { createLiveState } from './live-state';
import { sections } from './sections';
import { normalizeHash, resolveRoute } from './routes';
import type { OverviewSection, SectionContext } from './sections/types';
import { STALE_RELOAD_KEY, shouldReloadForStaleChunk } from './stale-chunk';
import { setHtml } from '@/utils/safe-html';

const $ = (id: string) => document.getElementById(id)!;
const navEl = $('nav'), contentEl = $('content');

// ── 側欄：釘選／收合／滑入 ────────────────────────────────────────────
// 三個 body[data-nav] 狀態：
//   pinned＝佔一欄的常駐側欄（預設）
//   hidden＝不佔版面寬度，滑鼠移到左緣熱區（或 tab 進去）才浮出，離開即收回
//   open  ＝浮層被按鈕**固定**打開（窄視窗的抽屜行為，見下）
// 釘選意願存 localStorage（純 UI 偏好，不進 Dexie、不進備份，同各分區的顯示偏好）。
//
// **視窗窄時一律不釘選**：220px 側欄會把內容區壓到不能看；這只影響當下狀態，不覆寫
// 使用者的釘選意願，視窗放大就自動恢復。窄視窗的按鈕因此控制浮層開合。
const NAV_KEY = 'kc-overview-nav';
const NAV_SIDE_KEY = 'kc-overview-nav-side';
// 與 index.html 窄視窗 @media (max-width: 836px) 同一門檻。
const NAV_NARROW = 836;

let navPinned = (() => {
    try { return localStorage.getItem(NAV_KEY) !== 'hidden'; } catch { return true; }
})();
/** 僅在「非釘選」時有意義：浮層是否被按鈕固定打開（不靠 hover）。 */
let navOpen = false;
// 側欄靠左／右，與 pinned/hidden/open 三態正交（純版面鏡射，不影響其邏輯）。
let navSide: 'left' | 'right' = (() => {
    try { return localStorage.getItem(NAV_SIDE_KEY) === 'right' ? 'right' : 'left'; } catch { return 'left'; }
})();

const navNarrow = () => window.innerWidth <= NAV_NARROW;

function applyNav() {
    const pinned = navPinned && !navNarrow();
    document.body.dataset.nav = pinned ? 'pinned' : navOpen ? 'open' : 'hidden';
    document.body.dataset.navSide = navSide;
    const btn = $('nav-toggle');
    // 圖示表示「按下去會發生什麼」：目前看得到就給收合符號，看不到就給選單符號。
    const shown = pinned || navOpen;
    btn.textContent = shown ? '⟨' : '☰';
    btn.setAttribute('aria-pressed', String(shown));
    btn.title = shown ? t('ov.navHide') : t('ov.navPin');

    // 按鈕文字＝「按下去會移到哪一側」，同上面 nav-toggle 的「顯示按下去的結果」慣例。
    const sideBtn = $('nav-side-toggle');
    sideBtn.textContent = navSide === 'left' ? '⇥' : '⇤';
    sideBtn.title = navSide === 'left' ? t('ov.navSideToRight') : t('ov.navSideToLeft');
}

/** 抽屜開著時（窄視窗）點了導覽或內容就收起來——這是抽屜的一般預期行為。 */
function closeNavOverlay() {
    if (!navOpen) return;
    navOpen = false;
    applyNav();
}

$('nav-toggle').addEventListener('click', () => {
    if (navNarrow()) {
        navOpen = !navOpen;          // 窄視窗：切浮層開合，不動釘選意願
    } else {
        navPinned = !navPinned;
        navOpen = false;
        try { localStorage.setItem(NAV_KEY, navPinned ? 'pinned' : 'hidden'); } catch { /* 隱私模式：靜默 */ }
    }
    applyNav();
});
$('nav-side-toggle').addEventListener('click', () => {
    navSide = navSide === 'left' ? 'right' : 'left';
    try { localStorage.setItem(NAV_SIDE_KEY, navSide); } catch { /* 隱私模式：靜默 */ }
    applyNav();
});
navEl.addEventListener('click', closeNavOverlay);
contentEl.addEventListener('click', closeNavOverlay);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeNavOverlay(); });
window.addEventListener('resize', () => {
    if (!navNarrow()) navOpen = false;   // 放寬後回到釘選／hover 模式，關閉浮層
    applyNav();
});

initLang();
applyTheme();
// 其他頁面（面板／另一個總括分頁）切換語言或主題時，本頁即時跟著套用並重繪；
// senkaHeader 由戰果分區自行透過 storage 事件原地同步 checkbox，避免整頁重繪洗掉狀態。
onPrefsChange(kind => { if (kind !== 'senkaHeader') renderAll(); });

// 共用狀態：載入時重播 db.events 重建一次，之後接收 background 廣播持續套用新事件
// （live-state.ts，只套用 reducer、不做投影）。載入完成前 state 是空的，完成後重繪目前分區。
// 新事件只通知本次 render 有註冊的分區；分頁在背景時累積起來，切回前景再一次送出。
let stateListeners: ((paths: readonly string[]) => void)[] = [];
// 去重：監聽器只在意「哪些路徑變過」，背景分頁每個即時事件都重複推入會無限增長。
const deferredPaths = new Set<string>();
function notifyState(paths: readonly string[]) {
    if (document.hidden) { for (const path of paths) deferredPaths.add(path); return; }
    for (const listener of stateListeners) {
        try { listener(paths); } catch (error) { console.error('[overview] 分區即時更新失敗', error); }
    }
}
document.addEventListener('visibilitychange', () => {
    if (document.hidden || !deferredPaths.size) return;
    const paths = [...deferredPaths];   // Set 保留首次出現順序
    deferredPaths.clear();
    notifyState(paths);
});
const live = createLiveState(() => renderSection(), notifyState);

// ── hash 路由（#/<sectionId>，可直接以網址深連結到特定分區）──────────
function currentSectionId(): string {
    return resolveRoute(location.hash, sections).id;
}

function renderNav() {
    const cur = currentSectionId();
    setHtml(navEl, sections.map(s =>
        `<a href="#/${s.id}" class="${s.id === cur ? 'active' : ''}">${esc(t(s.titleKey))}</a>`).join(''));
}

// 路由／語言重繪世代：過期的 sec.render 只寫進已卸離的 host，不得蓋掉目前分區。
let renderGeneration = 0;
// 本次 render 的生命週期；下一次 render 開頭 abort，讓上一個分區的全域監聽與計時器收尾。
let renderAbort: AbortController | null = null;

// 每次 render 一份 context：分區在 await 之後才註冊的監聽，若已換分區就丟棄，
// 不能掛進新分區的 stateListeners（會留住舊分區閉包並持續觸發重讀）。
function sectionContext(gen: number, signal: AbortSignal): SectionContext {
    return {
        rerender: () => renderSection(),
        get state() { return live.state; },
        reloadState: () => live.reload(),
        signal,
        onStateChange: (listener) => { if (gen === renderGeneration) stateListeners.push(listener); },
    };
}

async function renderSection() {
    const gen = ++renderGeneration;
    renderAbort?.abort();
    const abort = renderAbort = new AbortController();
    stateListeners = [];
    const entry = sections.find(s => s.id === currentSectionId())!;
    // 分區名放前面、品牌短名放後面：瀏覽器分頁標題從尾端截斷，會變動的分區名須優先可見
    document.title = `${t(entry.titleKey)} — ${t('ov.brandShort')}`;
    // 分區畫進獨立 host：新一次 render 會清掉 contentEl（卸離現有的 host），較早的 await
    // 結束後即使繼續寫 host 也不會污染目前畫面。
    const host = document.createElement('div');
    host.className = 'ov-section-host';
    contentEl.replaceChildren(host);
    // 分區 render 丟出例外時**不能靜默留白**——使用者只會看到「介面不見了」，
    // 卻沒有任何線索可回報。一律接住並顯示原因（完整堆疊仍進 Console）。
    // 分區程式碼依分區載入（見 sections/index.ts）；本機 chunk，載入時間短到不必另畫載入中。
    // 載入失敗只會是這頁開著時擴充重新 build／更新過：chunk 檔名帶內容雜湊，舊頁要的檔已不在。
    // 自動重新整理一次接上新版本（網址的分區 hash 保留）；短時間內又失敗就不再重整，改顯示原因與重新整理鈕。
    let sec: OverviewSection;
    try {
        sec = await entry.load();
    } catch (error) {
        if (gen !== renderGeneration) return;
        console.error(`[overview] 分區 ${entry.id} 程式載入失敗`, error);
        const now = Date.now();
        const last = Number(sessionStorage.getItem(STALE_RELOAD_KEY) ?? '');
        if (shouldReloadForStaleChunk(Number.isFinite(last) ? last : null, now)) {
            sessionStorage.setItem(STALE_RELOAD_KEY, String(now));
            location.reload();
            return;
        }
        setHtml(host, `<div class="ov-empty">${esc(t('ov.sectionStale'))} <button type="button" class="ov-btn ov-stale-reload">${esc(t('ov.reloadPage'))}</button></div>`);
        host.querySelector('.ov-stale-reload')?.addEventListener('click', () => location.reload());
        return;
    }
    if (gen !== renderGeneration) return;
    try {
        await sec.render(host, sectionContext(gen, abort.signal));
        if (gen !== renderGeneration) return;
    } catch (error) {
        if (gen !== renderGeneration) return;
        console.error(`[overview] 分區 ${entry.id} render 失敗`, error);
        setHtml(host, `<div class="ov-empty">${esc(t('ov.loadFailed', { msg: String((error as Error)?.message ?? error) }))}</div>`);
    }
}

function renderAll() {
    $('page-title').textContent = t('ov.title');
    applyNav();          // 側欄按鈕的提示文字也吃語言，故跟著整頁重繪
    renderHeaderControls();
    renderNav();
    renderSection();
}

// ── header：語言選單＋主題切換 ─────────────────────────────
function renderHeaderControls() {
    const langSel = $('lang-select') as HTMLSelectElement;
    setHtml(langSel, LANGS.map(l =>
        `<option value="${l.code}" ${getLang() === l.code ? 'selected' : ''}>${esc(l.label)}</option>`).join(''));
    // 主題按鈕顯示「切過去會變成」的那一邊
    $('theme-toggle').textContent = getTheme() === 'dark' ? t('ov.themeLight') : t('ov.themeDark');
}

$('lang-select').addEventListener('change', e => {
    persistLang((e.target as HTMLSelectElement).value as Lang);
    renderAll();
});
$('theme-toggle').addEventListener('click', () => {
    persistTheme(getTheme() === 'dark' ? 'light' : 'dark');
    renderHeaderControls();
});
// 合併前的舊網址（#/build-log 等）先改寫成新分區的標準 hash，再畫導覽與分區。
window.addEventListener('hashchange', () => { normalizeHash(sections); renderNav(); renderSection(); });

normalizeHash(sections);
renderAll();
