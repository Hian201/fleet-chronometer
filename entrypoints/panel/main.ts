import { db, type ApiEventRow } from '@/utils/db';
import { MSG_POST_PROCESS_SKIPS, POST_PROCESS_SKIP_META_KEY, type PostProcessSkipEntry } from '@/utils/post-process-step';
import { setRuntimeEdgeLetters } from '@/utils/map-node-letters';
import { MSG_MAP_LABELS } from '@/utils/map-labels';
import { diffLabel, isEventWorld } from '@/utils/sortie-detail';
import { EventProjector, projectEventAndAdvance } from '@/utils/event-projector';
import { advanceProjectionCursor, readProjectionCursor } from '@/utils/projection-cursor';
import {
    GameState,
    type ShipView, type FleetView, type SortieInfoView,
} from '@/utils/state';
import { isBossNode } from '@/utils/boss-node';
import { condTier, fleetCondRecoveryEta, fleetSupplyCapAt } from '@/utils/cond';
import { readCondPhase } from '@/utils/cond-phase-store';
import {
    planAnchorageRepair, planMoraleSupply, nextSettlementIn, moraleTimer,
    type AnchorageRepairPlan, type MoralePlan,
} from '@/utils/repair';
import { applySnapshotBaseline, planStateRecovery } from '@/utils/state-recovery';
import { applyArchivedQuestObservations } from '@/utils/quest-observed';
import { applyArchivedQuestSeen } from '@/utils/quest-seen';
import { isDebugUiEnabled } from '@/utils/debug-ui';
import { esc, gearIconHtml, idleLabelHtml, matIconHtml as matIconFile } from '@/utils/html-escape';
import { idleMarks, nextPracticeReset, practiceRound } from '@/utils/idle-check';
import { expedDisplayName, getLang, t } from '@/utils/ui-i18n';
import {
    MSG_CAPTURE_HEALTH, MSG_CAPTURE_HEALTH_GET, parseCaptureHealthSummary, type CaptureHealthSummary,
} from '@/utils/capture-health';
import { hasGameAccess, onGameAccessChange, requestGameAccess } from '@/utils/game-access';
import { formatDateTime, formatTime } from '@/utils/date-format';
import { PANEL_INNER_WIDTH } from '@/utils/game-page';
import {
    formatTimingReport, parseCaptureTiming, toTimingRecord, wallNow,
    type CaptureTiming, type CaptureTimingRecord,
} from '@/utils/capture-timing';
import { getSenkaHeaderPinned, initLang, applyTheme, onPrefsChange } from '@/utils/ui-prefs';
import { senkaMonthOf } from '@/utils/senka';
import { loadSenkaTarget, onSenkaTargetChange } from '@/utils/senka-prefs';
import {
    loadSenkaMonthData, loadSenkaRankingsForMonth, type SenkaMonthData, type SenkaMonthRankings,
} from '@/utils/senka-readings';
import { RANKING_API_PATH } from '@/utils/senka-store';
import { buildSenkaMonthView, type SenkaMonthView } from '@/utils/senka-view';
import { practiceBattleHeadHtml, practiceListHtml, type PracticeRow } from './practice';
import { sortieDropSlotHtml } from './sortie-drop';
import { patchSortieInPlace } from './sortie-patch';
import { encounterScopeLabel, encounterVisibleKey, encountersBodyHtml, encountersNodeOnlyHtml, type EncounterNames } from './sortie-encounters';
import { summarizeEncounters } from '@/utils/node-encounters';
import { sortieBattleHtml } from './sortie-battle';
import { FORMATION_KEYS, aaciGunHtml, formationSvgHtml, lbasAircraftHtml, searchRadarHtml, supportAircraftHtml } from './sortie-glyphs';
import { NON_BATTLE_NODE_KINDS, getEdgeLetter, sortieHeaderHtml } from './sortie-header';
import type { TacticalCardKind } from './sortie-system';
import { useItemDisplayName } from '@/utils/item-catalog';
import { remodelStep } from '@/utils/remodel-goals';
import { remodelItemEntries } from '@/utils/remodel-cost-label';
import { bossHpReplaySpecificity, observedBossHp } from '@/utils/boss-hp';
import { NODE_KIND_KEYS, nodeKindKey } from '@/utils/map-node-kind';
import { mountOrder, renderOrder } from './order';
import { alvU, blankChip, gearChip, impMark, slotCountTitle, slotExtraNote } from './gear-chips';
import { mountGeneral } from './general';
import { questDay } from '@/utils/quest-goals';
import { mountFactoryTabs } from './factory-today';
import { openingAswBadge } from './opening-asw';
import { expeditionSelectionForDeck } from '../../utils/expedition-selection';
import { mountFleetPhoto } from './fleet-photo';
import { fitHeaderScale } from './header-fit';
import { mountSenkaTray, senkaHeaderButtonHtml } from './senka-tray';
import { loadExcludeCatch, loadExcludedMaps, onExcludeCatchChange, onExcludedMapsChange } from '@/utils/sortie-exclude';
import { depthChargeSeasonActive, fleetDepthCharges, loadDcReminderOff, onDcReminderChange, saveDcReminder } from '@/utils/depth-charge';
import { currentSeasonRange, latestSeason, onSeasonEndChange, SAURY_ITEM, saveInferredEnd, SeasonEndDetector, type InferredEnd } from '@/utils/catch-season';
import { catchAlertQueryFrom, catchAlertsToFire, loadCatchAlertFired, loadCatchAlertRule, saveCatchAlertFired } from '@/utils/catch-alert';
import { replyWhenSettled } from '@/utils/runtime-reply';
import { downloadBlob } from '@/utils/download';
import { setHtml } from '@/utils/safe-html';
const $ = (id: string) => document.getElementById(id)!;
const headerEl = $('header'), noticeEl = $('notice'), tabsEl = $('tabs'), generalEl = $('tab-general'), activityEl = $('tab-activity'),
    log = $('log'), fleetnavEl = $('fleetnav'), fleetsEl = $('fleets'), airBasesEl = $('air-bases'),
    wantedEl = $('wanted'), timingEl = $('capture-timing'),
    facLiveEl = $('factory-live'),
    orderEl = $('tab-order'),
    tabpanelEl = $('tabpanel'),
    photoTrayEl = $('photo-tray'),
    senkaTrayEl = $('senka-tray');
const state = new GameState();
// 不記錄的海域可能在總括頁被改動；用 storage 事件同步，下一場出擊開始時生效。
let excludedSortieMaps = new Set(loadExcludedMaps());
onExcludedMapsChange(maps => { excludedSortieMaps = new Set(maps); });
let excludedCatch = loadExcludeCatch();
onExcludeCatchChange(on => { excludedCatch = on; });
const projector = new EventProjector({
    state, mode: 'persist', tables: db,
    skipSortieMap: map => excludedSortieMaps.has(map),
    recordExcludedCatch: () => excludedCatch,
});
async function fitPanelInnerWidth() {
    const inner = document.documentElement.clientWidth;
    const delta = PANEL_INNER_WIDTH - inner;
    if (Math.abs(delta) < 1) return;
    try {
        const win = await browser.windows.getCurrent();
        if (typeof win.id !== 'number' || typeof win.width !== 'number') return;
        await browser.windows.update(win.id, { width: Math.round(win.width + delta) });
    } catch {
        /* 側欄等無法改寬的載體維持現有寬。 */
    }
}
void fitPanelInnerWidth();
// 面板顯示語言＋主題：持久化／偵測／跨頁同步抽到 utils/ui-prefs.ts（panel/popup/overview
// 三頁共用；utils/ui-i18n.ts 仍只放純函式，維持 state.ts 可獨立編譯）。
// 語言/主題以「鎮守府情報總括」為控制中心，但任一頁切換都會經 storage 事件廣播到其他
// 已開頁面——面板收到就套用並整頁重繪。
initLang();
applyTheme();
mountOrder(orderEl, () => state);
// 語言／主題變更（其他擴充頁面改的，經 storage 事件送來）：靜態文字、動態渲染，以及
// 兩個「不在 renderAll 裡」的區塊都要跟著換——遠征下拉的選項在 renderExped 內只建一次
// （靠 expedSelLang 偵測語言），待驗證封包清單則要重讀 DB 才能換掉按鈕與說明文字。
onPrefsChange(kind => {
    if (kind === 'senkaHeader') {
        senkaPinned = getSenkaHeaderPinned();
        if (!senkaPinned) {
            senkaLoadGen++;
            senkaData = null;
            senkaRankings = null;
            senkaMonthKey = '';
            senkaSummary = null;
            if (senkaTray.isOpen()) senkaTray.setOpen(false);
            senkaTray.setState({ summary: null, loading: false, error: null });
        } else if (senkaData === null) {
            void refreshSenka();
        }
        renderHeader();
        renderTabs();
        return;
    }
    applyStaticI18n();
    if (noticeKind === 'capture') setNotice('none');
    photo.relabel();
    senkaTray.relabel();
    renderAll();
    if (isDebugUiEnabled()) void renderWanted().catch(() => { });
    relabelTiming();
});
// 靜態 HTML（index.html 內非 JS 產生的標題文字）的翻譯套用點：切語言時連同動態渲染一起重跑。
function applyStaticI18n() {
    document.documentElement.lang = getLang() === 'zh-TW' ? 'zh-Hant-TW' : getLang();
    document.title = t('ov.brandShort');   // 面板彈出視窗的標題也用在地化品牌短名
    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => {
        el.textContent = t(el.dataset.i18n!);
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach(el => {
        el.title = t(el.dataset.i18nTitle!);
    });
    document.querySelectorAll<HTMLImageElement>('[data-i18n-alt]').forEach(el => {
        el.alt = t(el.dataset.i18nAlt!);
    });
}
applyStaticI18n();
// maxId 只代表本次 panel 已重建到哪一筆；projectionThroughEventId 才是四張 derived tables
// 與 cleared 更新的耐久進度。snapshot、render、wanted 與 autoSwitch 都不得改動後者。
let maxId = 0, projectionThroughEventId = 0, ready = false;
const pending: number[] = [];   // 待消費的 live 事件 id（保持由小到大）
let tab: 'general' | 'exped' | 'activity' | 'sortie' | 'factory' | 'order' = 'general';
let manualOverride = false;          // 使用者手動切過分頁後暫停自動切換
let currentContext: string | null = null;  // 目前情境（port / sortie / exped）
let expedId: number | null = null;
const selectedExpedByFleet = new Map<number, number>();
let view: number[] = [0];
let cn = 1;
let showLbas = false;
let selectedLbasArea: number | null = null;
// 一般大破卡點擊後只隱藏文字，紅框仍固定覆蓋航空戰欄，不另設會擠壓版面的收縮態。
let taihaDetailsHidden = false;
let openTacticalCard: TacticalCardKind | null = null;
/** 上次 renderSortie() 所繪製的交戰識別值；同場交戰原地修補 DOM，不重建戰術卡節點。 */
let renderedBattleEngagementId: number | null = null;
// 編成寫真托盤：拍攝對象跟著下方艦隊切換（單隊／連合／基地航空隊）。開啟時取代 #tabpanel；
// 自動切換分頁（autoSwitch）仍在背後照常運作，關閉托盤即回到當下應顯示的分頁。
// 本月戰果托盤與寫真托盤互斥，同一時間最多開一個。
let senkaPinned = getSenkaHeaderPinned();
let senkaData: SenkaMonthData | null = null;
let senkaRankings: SenkaMonthRankings | null = null;
let senkaMonthKey = '';
let senkaSummary: SenkaMonthView | null = null;
let senkaLoadGen = 0;
let senkaLastTickMin = -1;

function syncTrayVisibility() {
    tabpanelEl.hidden = photo.isOpen() || senkaTray.isOpen();
}

const senkaTray = mountSenkaTray({
    root: senkaTrayEl,
    onOpenChange: (isOpen, focus) => {
        if (isOpen && photo.isOpen()) photo.setOpen(false);
        syncTrayVisibility();
        renderHeader();
        renderTabs();
        if (!isOpen && focus === 'points') document.getElementById('points')?.focus();
    },
});

const photo = mountFleetPhoto({
    root: photoTrayEl,
    state,
    target: () => showLbas ? { kind: 'lbas', area: selectedLbasArea }
        : isCombinedView() ? { kind: 'combined' } : { kind: 'fleet', deck: view[0] ?? 0 },
    cn: () => cn,
    onOpenChange: (isOpen) => {
        if (isOpen && senkaTray.isOpen()) senkaTray.setOpen(false);
        syncTrayVisibility();
        renderHeader();
        renderTabs();
    },
});

async function refreshSenka() {
    if (!senkaPinned) return;
    const gen = ++senkaLoadGen;
    const now = Date.now();
    const month = senkaMonthOf(now);
    if (!senkaSummary) senkaTray.setState({ loading: true, error: null });
    try {
        const [data, rankings] = await Promise.all([
            loadSenkaMonthData(db, month),
            loadSenkaRankingsForMonth(db.senkaRankings, month),
        ]);
        if (gen !== senkaLoadGen || !senkaPinned) return;
        const freshNow = Date.now();
        senkaData = data;
        senkaRankings = rankings;
        senkaMonthKey = `${month.year}-${month.month}`;
        senkaSummary = buildSenkaMonthView(data, rankings, loadSenkaTarget(), freshNow);
        senkaLastTickMin = Math.floor(freshNow / 60_000);
        senkaTray.setState({ summary: senkaSummary, loading: false, error: null });
        if (ready) renderHeader();
    } catch (err) {
        if (gen !== senkaLoadGen || !senkaPinned) return;
        senkaTray.setState({ loading: false, error: describeError(err) });
        if (ready) renderHeader();
    }
}

function tickSenka() {
    if (!ready || !senkaPinned) return;
    const now = Date.now();
    const min = Math.floor(now / 60_000);
    if (min === senkaLastTickMin) return;
    senkaLastTickMin = min;
    const month = senkaMonthOf(now);
    const key = `${month.year}-${month.month}`;
    if (key !== senkaMonthKey) {
        void refreshSenka();
        return;
    }
    rebuildSenkaView(now);
}

/** 以快取的當月資料重算檢視（每分鐘倒數、目標設定變更時用，不重讀 DB）。 */
function rebuildSenkaView(now: number) {
    if (senkaData === null) return;
    senkaSummary = buildSenkaMonthView(senkaData, senkaRankings, loadSenkaTarget(), now);
    senkaTray.setState({ summary: senkaSummary, loading: false, error: null });
    renderHeader();
}
// 目標只在情報總括設定；面板只讀，收到 storage 事件就以快取資料重算差額。
onSenkaTargetChange(() => { if (ready && senkaPinned) rebuildSenkaView(Date.now()); });
// 資源圖示：面板慣用 i18n key（'mat.fuel'），轉成共用 matIconHtml 的檔名＋alt。
const matIconHtml = (key: string) => matIconFile(key.slice(4), t(key));
const fmt = (t: number) => {
    const s = Math.max(0, Math.floor((t - Date.now()) / 1000));
    return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
// 與 fmt() 不同：吃「剩餘毫秒」而非絕對時刻，且只到分:秒（泊地修理/給糧的週期
// 都在 20 分內，不需要小時位）。
const mmss = (ms: number) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
// 泊地修理／給糧倒數的文字。0＝週期已滿，下次進母港即結算。
const countdownText = (ms: number) => (ms <= 0 ? t('repair.ready') : mmss(ms));
// 士氣回到 49（給糧為 54）的倒數文字。時刻已過＝下次進母港就會達到
// （面板上的 cond 要等母港封包才更新）。54 不用泊地分組的「可結算」，避免與週期倒數混淆。
const condCountdownText = (eta: number, supply = false) => {
    const ms = eta - Date.now();
    return ms <= 0 ? t(supply ? 'cond.supplyReady' : 'cond.recoverReady') : mmss(ms);
};
// ── 狀態橫幅 ──────────────────────────────
// 面板「看起來壞掉」的三種狀態（還在載入／讀取暫時失敗積壓中／已停止接收）都必須在
// 畫面上說出原因：只寫 console 的話使用者只會看到一個不動的面板，無從判斷該不該重載。
// fatal 一旦顯示就不再被其他訊息蓋掉——那是使用者唯一的線索，只能由重新載入清除。
// 沒有遊戲網站存取權（access，僅 Firefox）排在擷取失效之前：腳本根本沒注入，遊戲框無從回報。
// 擷取失效（capture）是遊戲框回報的持續狀態：其他提示收掉後才顯示；
// 重新載入面板無助於恢復，所以不放重新載入鈕。
// 後處理略過（skipped）優先序最低：背景某些步驟因封包異常沒做，其餘照常（硬約束 4），
// 玩家按「知道了」就刪掉摘要；之後再發生會重新出現。
type NoticeKind = 'none' | 'loading' | 'backlog' | 'access' | 'capture' | 'skipped' | 'fatal';
let noticeKind: NoticeKind = 'none';
let gameAccess = true;
let captureHealth: CaptureHealthSummary = { status: 'unknown' };
let skippedSteps: PostProcessSkipEntry[] = [];
const skippedDetail = () => [t('panel.skippedHint'), '', t('panel.skippedDetail'),
    ...skippedSteps.map(entry => `${entry.path} · ${entry.step} · ${entry.error} ×${entry.count}`)].join('\n');
function setNotice(kind: NoticeKind, text = '', hint = '') {
    if (noticeKind === 'fatal' && kind !== 'fatal') return;
    if (kind === 'none' && !gameAccess) {
        kind = 'access';
        text = t('panel.accessMissing');
        hint = t('panel.accessMissingHint');
    } else if (kind === 'none' && captureHealth.status === 'missed') {
        kind = 'capture';
        text = t('panel.captureMissed');
        hint = t('panel.captureMissedHint');
    } else if (kind === 'none' && skippedSteps.length) {
        kind = 'skipped';
        // 一行放得下的長度只夠主句；原因與詳細放在 title。
        text = t('panel.skipped', { n: skippedSteps.length });
    }
    noticeKind = kind;
    noticeEl.title = captureHealth.status === 'missed' && kind === 'capture'
        ? `${t(`panel.captureReason.${captureHealth.reason}`)}\n${t('panel.captureUpdateHint')}`
        : kind === 'skipped' ? skippedDetail() : '';
    if (kind === 'none') {
        noticeEl.hidden = true;
        setHtml(noticeEl, '');
        return;
    }
    noticeEl.hidden = false;
    noticeEl.className = kind === 'fatal' || kind === 'access' || kind === 'capture' ? 'err' : '';
    setHtml(noticeEl, `<span class="grow">${esc(text)}${hint ? ` ${esc(hint)}` : ''}</span>` +
        (kind === 'fatal' ? `<button data-reload="1">${esc(t('panel.reload'))}</button>` : '') +
        (kind === 'access' ? `<button data-allow-game="1">${esc(t('panel.accessAllow'))}</button>` : '') +
        (kind === 'skipped' ? `<button data-dismiss-skips="1">${esc(t('panel.dismiss'))}</button>` : ''));
}
// 載入中／積壓中的提示優先；它們收掉時 setNotice('none') 會改顯示持續狀態。
function refreshIdleNotice() {
    if (noticeKind !== 'loading' && noticeKind !== 'backlog') setNotice('none');
}
function applyCaptureHealth(value: unknown) {
    const next = parseCaptureHealthSummary(value);
    if (!next) return;
    captureHealth = next;
    refreshIdleNotice();
}
async function refreshGameAccess() {
    gameAccess = await hasGameAccess();
    refreshIdleNotice();
}
async function refreshSkippedSteps() {
    try {
        const row = await db.meta.get(POST_PROCESS_SKIP_META_KEY);
        skippedSteps = row?.key === POST_PROCESS_SKIP_META_KEY ? row.entries : [];
    } catch {
        return;   // 讀不到摘要不影響面板；下次通知再讀
    }
    refreshIdleNotice();
}
browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === MSG_CAPTURE_HEALTH) applyCaptureHealth(msg.health);
    if (msg?.type === MSG_POST_PROCESS_SKIPS) void refreshSkippedSteps();
    // 遊戲內補出的節點字母：只更新查表，下次重繪節點時就會用上。
    if (msg?.type === MSG_MAP_LABELS) setRuntimeEdgeLetters(msg.map, msg.letters);
});
void browser.runtime.sendMessage({ type: MSG_CAPTURE_HEALTH_GET })
    .then(applyCaptureHealth)
    .catch(() => { });
void refreshSkippedSteps();
onGameAccessChange(() => { void refreshGameAccess(); });
void refreshGameAccess();
noticeEl.addEventListener('click', e => {
    const target = e.target as HTMLElement;
    if (target.closest('button[data-reload]')) location.reload();
    if (target.closest('button[data-allow-game]')) void requestGameAccess().then(refreshGameAccess);
    if (target.closest('button[data-dismiss-skips]')) {
        skippedSteps = [];
        setNotice('none');
        void db.meta.delete(POST_PROCESS_SKIP_META_KEY).catch(() => { });
    }
});
// 例外訊息原樣顯示（Dexie 的版本衝突等錯誤訊息本身就是最有用的線索），不改寫、不吞。
const describeError = (error: unknown) =>
    error instanceof Error ? (error.message || error.name) : String(error);
const expedFleetLabel = document.getElementById('exped-fleet-label')!;
const expedSel = document.getElementById('exped-select') as HTMLSelectElement;
const expedCheckEl = document.getElementById('exped-check')!;
const currentExpedFleet = () => view[0] ?? 0;   // 永遠跟隨艦隊分頁目前選的第一支
let expedFleetShown: number | null = null;   // 遠征分頁上次渲染的艦隊，用來偵測切換以帶出該隊上次遠征
let expedSelLang: ReturnType<typeof getLang> | null = null;   // 遠征下拉建立當下的語言，換語言要重建選項
let lastHeaderHtml = '';
function renderHeader() {
    const c = state.counts();
    // 標籤改用圖示（艦＝軍艦側影／裝＝金銀齒輪，與遊戲原圖同語彙）；
    // 全名放 title 供 hover 與無障礙，排版不再受各語系字寬影響。
    // first：第一個統計靠右推開（margin-left:auto），名稱與統計之間不另放撐開用的元素
    const stat = (kind: string, label: string, cur: number, max: number, margin: number, first = false) =>
        `<span class="stat${first ? ' first' : ''} ${max > 0 && cur >= max - margin ? 'warn' : ''}" title="${esc(label)}">` +
        `<img class="h-icon" src="/icons/ui/${kind}.svg" alt="${esc(label)}"> <b>${cur}/${max || '?'}</b></span>`;
    // 提督名＋等級成組共用一個 title（hover 補回「全名　Lv等級」）。遊戲限定名稱最長 12 文字；
    // 放不下時由 fitHeader() 整排等比縮小，名稱維持完整，不靠省略號。
    const nick = state.nickname || '???';
    const photoOpen = photo.isOpen();
    const leftHtml = senkaPinned
        ? senkaHeaderButtonHtml(senkaSummary, senkaTray.isOpen(), getLang())
        : `<span class="idbox" title="${esc(nick)}　Lv${state.hqLv}">`
            + `<span class="nick">${esc(nick)}</span>`
            + `<span class="num">Lv${state.hqLv}</span>`
            + `</span>`;
    const html =
        leftHtml +
        stat('ship', t('header.ships'), c.ships, c.maxShips, 4, true) +
        stat('equip', t('header.equip'), c.gears, c.maxGears, 20) +
        `<button type="button" class="h-cam" data-photo="1" aria-pressed="${photoOpen}" title="${esc(t('photo.open'))}" aria-label="${esc(t('photo.title'))}">` +
        `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5.2h2.6L5.8 3.4h4.4l1.2 1.8H14v7.4H2z"/><circle cx="8" cy="8.6" r="2.4"/></svg></button>`;
    if (html !== lastHeaderHtml) {
        const active = document.activeElement as HTMLElement | null;
        const focusSel = active && headerEl.contains(active)
            ? (active.id === 'points' ? '#points' : active.dataset.photo ? '[data-photo]' : null)
            : null;
        lastHeaderHtml = html;
        setHtml(headerEl, html);
        if (focusSel) headerEl.querySelector<HTMLElement>(focusSel)?.focus();
    }
    fitHeader();
}
// 縮放結果依文字內容快取：renderHeader 隨事件頻繁重繪，內容沒變就不再反覆量測。
let headerFitKey = '';
let headerFitScale = 1;
function fitHeader(force = false) {
    const key = `${senkaPinned ? 'p' : 'n'}|${headerEl.textContent}|${getLang()}`;
    if (!force && key === headerFitKey) {
        headerEl.style.setProperty('--hs', String(headerFitScale));
        return;
    }
    headerFitKey = key;
    headerFitScale = fitHeaderScale(headerEl);
}
// 字型晚於第一次量測載入時字寬會變，載入完成後重量一次
void document.fonts?.ready.then(() => fitHeader(true));
headerEl.addEventListener('click', e => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-photo]')) photo.toggle();
    else if (target.closest('[data-senka]')) senkaTray.toggle();
});
// 語言/主題切換只在「鎮守府情報總括」進行（單一控制中心，見 utils/ui-prefs.ts）；
// 面板不再放語言選單，改由 onPrefsChange() 監聽 storage 事件被動同步套用＋重繪。
function renderTabs() {
    // 出擊／建造／開發／改修的「歷史紀錄清單」已移至「鎮守府情報總括」分頁；
    // 工廠分頁仍保留（只留「當下」看板：最新開發/改修結果＋建造中渠倒數，見
    // renderFactoryLive）——歷史清單移出不代表即時資訊要跟著消失。
    // 紀錄的擷取/歸檔仍在 consume() 進行（與是否顯示無關），總括頁讀 db 呈現歷史。
    // 「動態」分頁僅開發用 UI（見 utils/debug-ui.ts），正式建置不顯示。
    const trayOpen = photo.isOpen() || senkaTray.isOpen();
    const activityBtn = isDebugUiEnabled()
        ? `<button data-t="activity" class="${tab === 'activity' && !trayOpen ? 'on' : ''}">${t('tab.activity')}</button>`
        : '';
    // 托盤開著時資訊區被托盤取代，分頁列不標示選取（點任一分頁即關閉托盤）
    const on = (name: typeof tab) => (tab === name && !trayOpen ? 'on' : '');
    // 演習從遊戲的出擊選單進入，本輪剩餘場數的閒置圓點掛在出擊分頁（不可考時不標）。
    const practiceLeft = idleMarks(state, Date.now()).practice;
    setHtml(tabsEl, `
      <button data-t="general" class="${on('general')}">${t('tab.general')}</button>
      <button data-t="sortie" class="${on('sortie')}">${idleLabelHtml(t('tab.sortie'), practiceLeft ? t('idle.practice', { n: practiceLeft }) : null)}</button>
      <button data-t="exped" class="${on('exped')}">${t('tab.exped')}</button>
      <button data-t="factory" class="${on('factory')}">${t('tab.factory')}</button>
      <button data-t="order" class="${on('order')}">${t('tab.order')}</button>
      ${activityBtn}`);
}
// 切換分頁的共用函式（manual=true 代表使用者手動點選，會暫停自動切換）
function setTab(next: typeof tab, manual: boolean) {
    // 正式建置沒有動態分頁：若收到 activity 狀態，退回一般。
    const previous = tab;
    tab = next === 'activity' && !isDebugUiEnabled() ? 'general' : next;
    if (manual) manualOverride = true;
    // 切回一般分頁時入渠分組先顯示渠位；自動切換會重複呼叫，同分頁內不重設使用者選的檢視。
    // renderAll() 只在一般分頁顯示中才重繪它，所以在別的分頁期間到的事件（例如發出遠征）
    // 要在切入時補畫，否則會一直顯示切走前的內容。
    if (tab === 'general' && previous !== 'general') { renderGeneral.showDockSlots(); renderGeneral(); }
    generalEl.style.display = tab === 'general' ? '' : 'none';
    document.getElementById('tab-exped')!.style.display = tab === 'exped' ? '' : 'none';
    document.getElementById('tab-sortie')!.style.display = tab === 'sortie' ? '' : 'none';
    document.getElementById('tab-factory')!.style.display = tab === 'factory' ? '' : 'none';
    // 調度分頁要 flex 填滿 #tabpanel（表內部捲動）；其他分頁用預設 block。
    orderEl.style.display = tab === 'order' ? 'flex' : 'none';
    tabpanelEl.classList.toggle('has-general', tab === 'general');
    tabpanelEl.classList.toggle('has-factory', tab === 'factory');
    tabpanelEl.classList.toggle('has-order', tab === 'order');
    tabpanelEl.classList.toggle('has-exped', tab === 'exped');
    activityEl.style.display = tab === 'activity' && isDebugUiEnabled() ? '' : 'none';
    renderTabs(); renderExped(); renderSortie();
    if (tab === 'factory') renderFactory();
    if (tab === 'order') renderOrder();
}
// 依情境自動切換分頁：
//   - 進入新情境（ctx 改變）→ 一律切換並解除手動暫停
//   - 同一情境內（例如出擊中連續戰鬥）→ 若使用者手動切過分頁則尊重之，不強行切回
// 回傳是否剛進入新情境，供需要「進入時才定位一次」的子分頁使用。
function autoSwitch(desired: typeof tab, ctx: string): boolean {
    if (ctx !== currentContext) {
        currentContext = ctx;
        manualOverride = false;
        setTab(desired, false);
        return true;
    }
    if (!manualOverride) setTab(desired, false);
    return false;
}
tabsEl.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || !b.dataset.t) return;
    photo.setOpen(false);
    senkaTray.setOpen(false);
    setTab(b.dataset.t as typeof tab, true);
});
/** 關閉時若指標仍停在戰術觸發區內，暫掛 `tac-dismissed` 抑止 `:hover` 直到移離。 */
function dismissHoveredTacticalHosts(root: ParentNode | null) {
    if (!root) return;
    for (const host of root.querySelectorAll<HTMLElement>(
        '.s-system-signal:has(.s-tac-card):hover, .s-friendly-fleet:has(.s-tac-card):hover',
    )) {
        host.classList.add('tac-dismissed');
        host.addEventListener('pointerleave', () => host.classList.remove('tac-dismissed'), { once: true });
        // 若指標原本停在浮層本體（非按鈕上），卡片隱藏後不再命中 :hover，下一幀即釋放。
        requestAnimationFrame(() => { if (!host.matches(':hover')) host.classList.remove('tac-dismissed'); });
    }
}
function syncOpenTacticalCardDom(restoreFocusTo?: TacticalCardKind | null) {
    const sortieEl = document.getElementById('battle-content');
    if (!sortieEl) return;
    for (const btn of sortieEl.querySelectorAll<HTMLButtonElement>('[data-tac-toggle]')) {
        const kind = btn.dataset.tacToggle as TacticalCardKind | undefined;
        const isOpen = !!kind && openTacticalCard === kind;
        btn.setAttribute('aria-expanded', String(isOpen));
        const host = btn.closest<HTMLElement>('.s-system-signal, .s-friendly-fleet');
        host?.classList.toggle('tac-open', isOpen);
        host?.querySelector<HTMLElement>('.s-tac-body')?.setAttribute('tabindex', isOpen ? '0' : '-1');
    }
    if (restoreFocusTo) {
        sortieEl.querySelector<HTMLButtonElement>(`[data-tac-toggle="${restoreFocusTo}"]`)?.focus({ preventScroll: true });
    }
}
document.getElementById('battle-content')!.addEventListener('click', e => {
    const target = e.target as HTMLElement;
    const sortieEl = document.getElementById('battle-content');
    if (target.closest('[data-tac-close]')) {
        const prev = openTacticalCard;
        openTacticalCard = null;
        dismissHoveredTacticalHosts(sortieEl);
        syncOpenTacticalCardDom(prev);
        return;
    }
    const tacBtn = target.closest<HTMLButtonElement>('[data-tac-toggle]');
    if (tacBtn) {
        const host = tacBtn.closest<HTMLElement>('.s-system-signal, .s-friendly-fleet');
        const kind = tacBtn.dataset.tacToggle as TacticalCardKind;
        if (openTacticalCard === kind) {
            openTacticalCard = null;
            dismissHoveredTacticalHosts(sortieEl);
        } else {
            host?.classList.remove('tac-dismissed');
            openTacticalCard = kind;
        }
        syncOpenTacticalCardDom();
        return;
    }
    const encTab = target.closest<HTMLButtonElement>('[data-enc-tab]');
    if (encTab) {
        const box = encTab.closest('.s-encounters');
        const pane = encTab.dataset.encTab;
        box?.querySelectorAll<HTMLElement>('[data-enc-tab]').forEach(b => {
            b.classList.toggle('on', b === encTab);
            b.setAttribute('aria-selected', String(b === encTab));
        });
        box?.querySelectorAll<HTMLElement>('[data-enc-pane]').forEach(p => { p.hidden = p.dataset.encPane !== pane; });
        return;
    }
    const warning = target.closest<HTMLButtonElement>('#taiha-toggle');
    if (!warning) return;
    taihaDetailsHidden = !taihaDetailsHidden;
    renderSortie();
});
document.addEventListener('click', e => {
    if (!openTacticalCard) return;
    if ((e.target as HTMLElement | null)?.closest('[data-tac-toggle], .s-tac-card')) return;
    openTacticalCard = null;
    syncOpenTacticalCardDom();
});
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const sortieEl = document.getElementById('battle-content');
    if (openTacticalCard) {
        const prev = openTacticalCard;
        openTacticalCard = null;
        dismissHoveredTacticalHosts(sortieEl);
        syncOpenTacticalCardDom(prev);
        return;
    }
    const activeHost = (document.activeElement as HTMLElement | null)
        ?.closest<HTMLElement>('.s-tac-card')
        ?.closest<HTMLElement>('.s-system-signal, .s-friendly-fleet');
    dismissHoveredTacticalHosts(sortieEl);
    activeHost?.querySelector<HTMLButtonElement>('[data-tac-toggle]')?.focus({ preventScroll: true });
});
const renderGeneral = mountGeneral(state, fmt, countdownText);
// 工廠分頁的子分頁：看板（renderFactoryLive）與今日改修共用 #tab-factory。
const renderFactoryTabs = mountFactoryTabs(document.getElementById('tab-factory')!, state);
// 目前是否為聯合檢視（恰好第一＋第二艦隊）——view 無序，故用集合語意判斷。
function isCombinedView() {
    return view.length === 2 && view.includes(0) && view.includes(1);
}
// 該隊是否有大破或未補給的船——條件與 renderFleets/renderCombinedFleets 的
// danger/warn badge 相同，供艦隊編號 tab 判斷是否加紅框提醒。
function fleetNeedsAttention(f: FleetView) {
    // 退避艦已離開艦隊，它的大破／未補給不該再讓編成編號亮紅框（回港後才需要處理）。
    return f.ships.some(s => !s.escaped
        && ((s.maxhp && s.hp / s.maxhp <= 0.25) || s.fuel < s.maxFuel || s.bull < s.maxBull));
}
// 基地航空隊沒有大破/燃彈概念，「未補給」對應的是已配備隊有機數耗損未補滿
// （renderAirBases 的 sq.count < sq.maxCount，同一份 depleted 判斷）。
function lbasNeedsAttention() {
    return state.airBases_().some(ab => ab.squadrons.some(sq => sq.state === 1 && sq.count < sq.maxCount));
}
/**
 * 基地航空隊鈕要標的疲勞程度：任一中隊紅標記＝`exhausted`，否則任一黃標記＝`tired`。
 * 兩段各自對應遊戲內的 cond 0–19／20–29（封包送來已是換算好的狀態碼）。
 * **取最嚴重的一段**，不加總也不平均——按鈕只回答「要不要現在去看」，最慘的那一隊決定答案。
 * 範圍是所有海域（同 `lbasNeedsAttention`）：按鈕在收合狀態下不分海域，只挑一個海域看會漏報。
 */
function lbasCondSeverity(): 'tired' | 'exhausted' | null {
    let tired = false;
    for (const ab of state.airBases_()) {
        for (const sq of ab.squadrons) {
            if (sq.state !== 1) continue;
            // `lbasCondStateNow`（非 `lbasCondState`）：疲勞回復不推封包，直接用封包值
            // 會讓按鈕一直亮著遊戲裡早就消失的疲勞
            // 只有橙／赤才染色：`mild`（cond 1）遊戲本身不顯示標記，
            // 染上去等於比遊戲還吵，那是過度提醒的方向。
            const kind = state.lbasCondStateNow(sq.cond, ab);
            if (kind === 'exhausted') return 'exhausted';
            if (kind === 'tired') tired = true;
        }
    }
    return tired ? 'tired' : null;
}
/**
 * 出擊當下把編成檢視切到「這次出擊的那一隊」。出擊前多半在看別隊編組，
 * 一按出擊想看的必然是出擊中的隊；連合艦隊（旗艦隊為第1）自動切成 1+2 併看。
 *
 * 只在 `api_req_map/start` 觸發一次，同一次出擊之後使用者點哪隊就維持哪隊，
 * 故不需要 autoSwitch 那套 manualOverride。`showLbas` 刻意不動——出擊中基地
 * 航空隊同樣是要看的東西，把使用者從那裡拉走是搶操作。
 */
function switchFleetViewToSortie() {
    const fleetId = state.currentSortieFleetId;
    if (!Number.isSafeInteger(fleetId) || fleetId < 0 || fleetId > 3) return;
    view = state.combinedFlag > 0 && fleetId === 0 ? [0, 1] : [fleetId];
}
// 艦隊編號鈕上的泊地修理／給糧標記：不切換艦隊也看得出哪幾隊在運作。
// 只有一種時用圖示（吊臂＝修理、冰淇淋＝給糧，與母港「泊地」欄頭同一組），比文字好認；
// 兩種並存時兩顆圖示擠不進 407px 艦隊列（四隊全開會溢出），改用上下疊的 AR／AO 文字
// （三語共用的艦種代號，色同艦列範圍軌）。艦數放提示，倒數在母港「泊地」分組
// （提示不放倒數，因為鈕不會每秒重繪）。
function fleetOpsMarks(f: FleetView | undefined, n: number) {
    if (!f) return { tags: '', label: '' };
    const rep = planAnchorageRepair(f);
    const mor = planMoraleSupply(f);
    const lines: string[] = [];
    if (rep.active) lines.push(t('repair.navRepair', { f: n, n: rep.coverage }) + (rep.accelerated ? `（${t('repair.accelLabel')}）` : ''));
    if (mor.active) lines.push(t('repair.navMorale', { f: n, n: mor.slots.filter(s => s.willRecover).length }));
    const label = lines.join('\n');
    if (rep.active && mor.active) {
        return { tags: '<span class="nav-ops" aria-hidden="true"><span class="nav-op ar">AR</span><span class="nav-op ao">AO</span></span>', label };
    }
    if (rep.active) return { tags: '<img class="nav-op-icon" src="/icons/ui/dock.svg" alt="" aria-hidden="true">', label };
    if (mor.active) return { tags: '<img class="nav-op-icon" src="/icons/ui/provision.svg" alt="" aria-hidden="true">', label };
    return { tags: '', label: '' };
}
const fleetHasUpkeep = (f: FleetView | undefined) => !!f && (planAnchorageRepair(f).active || planMoraleSupply(f).active);
function renderFleetNav() {
    const names = ['1', '2', '3', '4'];
    const all = state.fleets();
    const lbasCond = lbasCondSeverity();
    const combinedLabel = state.combinedFlag ? t(`fleet.combinedTypeShort.${state.combinedFlag}`) : t('fleet.combined');
    const combinedTitle = state.combinedFlag
        ? `${t(`fleet.combinedType.${state.combinedFlag}`)}\n${t('fleet.combinedTitle')}`
        : t('fleet.combinedTitle');
    setHtml(fleetnavEl, names.map((n, i) => {
            const visible = !showLbas && view.includes(i);
            const marks = fleetOpsMarks(all[i], i + 1);
            // 大破／未補給只以編成編號的紅框提醒，故目前正在顯示的艦隊也要保留紅框；
            // 不再於艦隊資訊列重複塞「未補給」文字，避免七船編成多出一行而捲動。
            const cls = ['num', visible ? 'on' : '', all[i] && fleetNeedsAttention(all[i]) ? 'attn' : '', marks.tags ? 'has-ops' : ''].filter(Boolean).join(' ');
            const label = marks.label ? ` title="${esc(marks.label)}" aria-label="${esc(marks.label)}"` : '';
            return `<button data-i="${i}" class="${cls}"${label}>${n}${marks.tags}</button>`;
        }).join('') +
        // 聯合艦隊＝1+2 同時檢視的捷徑。遊戲當下若真的組了連合艦隊
        // （state.combinedFlag: 1=機動/2=水上/3=輸送），按鈕文字改顯示對應部隊種類，
        // 讓使用者不用猜就知道現在是哪種連合；未組連合時維持通用「連合艦隊」字樣。
        // 按鈕用短稱（英文全名在 407px 會換成兩行、把七船推出安全線），全名放提示。
        `<button data-combined="1" class="${!showLbas && isCombinedView() ? 'on' : ''}" title="${esc(combinedTitle)}">${combinedLabel}</button>` +
        // 疲勞（中隊 cond）與未補給（機數耗損）是兩種不同的提醒，各走各的 class：
        // 前者染文字與外框（分黃/紅兩段），後者維持既有的紅框。兩者可同時成立。
        `<span class="grow"></span><button data-lbas="1" class="${[showLbas ? 'on' : '', lbasNeedsAttention() ? 'attn' : '', lbasCond ? `cond-${lbasCond}` : ''].filter(Boolean).join(' ')}" ${state.airBases.size === 0 ? `title="${esc(t('lbas.selectAreaFirst'))}"` : ''}>${t('lbas.button')}</button>`);
}
fleetnavEl.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    // LBAS toggle
    if (b.hasAttribute('data-lbas')) {
        showLbas = !showLbas;
        fleetsEl.style.display = showLbas ? 'none' : '';
        airBasesEl.style.display = showLbas ? '' : 'none';
        renderFleetNav();
        if (showLbas) renderAirBases();
        photo.refresh();
        return;
    }
    // 聯合艦隊：切成 1+2 同時檢視；已在聯合狀態再按一次退回單看第一艦隊。
    if (b.hasAttribute('data-combined')) {
        if (showLbas) {
            showLbas = false;
            fleetsEl.style.display = '';
            airBasesEl.style.display = 'none';
            view = [0, 1];
        } else {
            view = isCombinedView() ? [0] : [0, 1];
        }
        renderFleetNav(); renderFleets(); renderExped(); photo.refresh();
        return;
    }
    if (b.dataset.i === undefined) return;
    if (showLbas) {
        showLbas = false;
        fleetsEl.style.display = '';
        airBasesEl.style.display = 'none';
    }
    // 單隊鈕一律只看該隊；聯合檢視只透過專屬「連合艦隊」鈕進入，避免用點擊順序隱含組合。
    const f = Number(b.dataset.i);
    view = [f];
    renderFleetNav(); renderFleets(); renderExped(); photo.refresh();
    // 點有泊地修理／給糧的艦隊時，資訊區同步切到一般分頁母港「泊地」分組（艦數與倒數在那裡）。
    // 出擊中不切：使用者多半只是瞄一眼別隊，不能把戰況畫面換掉；編成寫真開著時點艦隊是在選拍攝對象。
    if (currentContext !== 'sortie' && !photo.isOpen() && fleetHasUpkeep(state.fleets()[f])) {
        setTab('general', true);
        renderGeneral.showUpkeep();
    }
});
// 泊地修理／給糧的兩份計畫（艦列範圍軌用）＋編成摘要的狀態列。
// 修理／給糧的艦數與倒數不放在編成摘要：四個艦隊可能同時運作（明石／野埼可重複持有），
// 只看所選艦隊會漏掉別隊，故集中在一般分頁母港的「泊地」分組，並在艦隊編號鈕上標記（見 fleetOpsMarks）。
function repairPlansOf(f: FleetView) {
    const now = Date.now();
    const rep = planAnchorageRepair(f, f.repairAnchor == null ? undefined : now - f.repairAnchor);
    const mor = planMoraleSupply(f, f.moraleAnchor == null ? undefined : now - f.moraleAnchor);
    const base = f.mission ? `<span class="fs-op mission">${t('fleet.onMission')}</span>` : condRecoveryOp(f);
    // 遠征中的艦隊不會出擊，不提醒爆雷。
    const ops = base + (f.mission ? '' : depthChargeOp(f, !!base));
    return { rep, mor, ops };
}
// 秋刀魚祭的爆雷誤帶提醒（docs/saury-plan.md §4.3）：只在活動期間（depthChargeSeasonActive）、
// 艦隊帶爆雷類裝備時出現在編成摘要狀態列；與其他狀態同列時縮成「爆雷 n 艘」，說明放提示。
// 只是提醒，不擋出擊、不換裝；連合檢視沒有狀態列，不顯示。
// 點一下關閉本季的提醒（所有艦隊）；重新開啟在情報總括「打撈紀錄 › 道具捕撈」，兩邊經 storage 事件同步。
const SAURY = SAURY_ITEM;
let lastSauryCatchTs: number | null = null;
function depthChargeOp(f: FleetView, compact: boolean) {
    const season = latestSeason();
    // 結束時刻（官方 → 自填 → 推算）一過就不提醒，即使魚還沒回收（回收可能晚一次維修）。
    const range = currentSeasonRange(season);
    if (loadDcReminderOff(season.start) || !depthChargeSeasonActive({
        now: Date.now(), start: range.start, end: range.end,
        held: state.useItemCount(SAURY), lastCatchTs: lastSauryCatchTs,
    })) return '';
    const hits = fleetDepthCharges(f.ships);
    if (!hits.length) return '';
    const list = hits.map(h => `${f.ships[h.index].name}：${h.gears.join('、')}`).join('\n');
    const n = hits.length;
    return `<button type="button" class="fs-op dc-op" title="${esc(`${list}\n${t('fleet.dcTitle')}\n${t('fleet.dcDismiss')}`)}"><span class="fs-op-label">${esc(t('fleet.dcBadge'))}</span><span class="fs-op-time">${esc(t(`fleet.dc${compact ? 'Short' : 'Long'}${n === 1 ? 'One' : ''}`, { n }))}</span></button>`;
}
onDcReminderChange(() => { if (ready) renderFleets(); });
onSeasonEndChange(() => { if (ready) renderFleets(); });
// 最近 72 小時的秋刀魚捕獲時刻：面板開啟時讀一次，之後每場結算投影後更新。
async function refreshSauryCatch(): Promise<void> {
    try {
        const rows = await db.sorties.where('ts').aboveOrEqual(Date.now() - 72 * 3_600_000).toArray();
        const last = rows.filter(r => r.useItemDrops?.includes(SAURY)).reduce<number | null>((m, r) => Math.max(m ?? 0, r.ts), null);
        if (last === lastSauryCatchTs) return;
        lastSauryCatchTs = last;
        if (ready) renderFleets();
    } catch {
        /* 讀不到就沿用舊值；持有數與起點後 72 小時仍會讓提醒照常出現 */
    }
}
// 士氣里程碑：「士氣 [49] 時間 › [54] 時間」。49＝全隊回到 49；野埼給糧中另加 [54]＝給糧對象中
// 士氣最低者到 54（與背景通知同一定義）。目標值用線框小徽章、時間用一般文字，兩者靠字級與
// 外框區分；54 屬キラ區間，沿用士氣數字的 --sparkle。只在隊上有艦未滿 49 時出現，平時的
// 給糧週期倒數在一般分頁的「泊地」分組，摘要不寫「給糧」以免與週期倒數混淆。
// 出門中不顯示：回港時的士氣扣減未知，倒數沒有意義。
// 時刻是絕對值（與目前時間無關），故每秒 tick 只需比對 data-eta 改文字。
function condRecoveryOp(f: FleetView) {
    const eta = fleetCondRecoveryEta(f);
    if (!eta || eta.at === null) return '';
    const title = t('cond.recoverTitle', { n: eta.below }) + (eta.supplyHelps ? t('cond.recoverSupplyNote') : '');
    const capAt = fleetSupplyCapAt(f);
    const supply = capAt == null ? '' : `<span class="cond-ms-sep" aria-hidden="true">›</span>
        <span class="cond-ms" title="${esc(t('cond.supplyTitle'))}"><span class="cond-goal sparkle">54</span>
        <span class="fs-op-time ccd" data-eta="${capAt}" data-supply="1">${condCountdownText(capAt, true)}</span></span>`;
    return `<span class="fs-op cond-recover">
        <span class="fs-op-label">${t('cond.recoverBadge')}</span>
        <span class="cond-ms" title="${esc(title)}"><span class="cond-goal">49</span>
        <span class="fs-op-time ccd" data-eta="${eta.at}">${condCountdownText(eta.at)}</span></span>${supply}
      </span>`;
}
// 泊地修理／給糧的逐艦標記與左緣範圍軌。idx 為該艦在艦隊中的 0-based 位置。
// 回傳艦列範圍樣式；逐艦維修／給糧標記不再佔用艦列空間。
function repairMarks(idx: number, rep: AnchorageRepairPlan, mor: MoralePlan) {
    const cls: string[] = [];
    const repSlot = rep.active ? rep.slots[idx] : undefined;
    if (repSlot) {
        cls.push('rail-rep');
    }
    const morSlot = mor.active ? mor.slots[idx] : undefined;
    if (morSlot && !(idx === mor.sourceIndex)) {
        cls.push('rail-mor');
    }
    return { cls: cls.join(' ') };
}
// 退避艦標記：單隊放在固定 35.2px 狀態槽（標籤本身不跟著列變暗）；聯合仍附在艦名旁並整列淡出。
// 退避是「這艘已經不在艦隊裡了」的狀態，不是傷害等級，故用中性灰標，不佔用大破/中破語意色。
function escapedTag(s: ShipView) {
    return s.escaped
        ? `<span class="esc-tag" title="${esc(t('fleet.escapedTitle'))}">${esc(t('fleet.escaped'))}</span>`
        : '';
}
// 艦名 hover：一律顯示**封包原始日文艦名**（不是譯名）。這是與遊戲畫面對照的唯一
// 途徑；聯合檢視中原名也能補回省略號截掉的完整名稱，故不做「相同就省略」的最佳化。
function shipNameTitle(s: ShipView) {
    return ` title="${esc(s.nameJa || s.name)}"`;
}
function stClass(s: ShipView) {
    const r = s.maxhp ? s.hp / s.maxhp : 1;
    return r <= 0.25 ? 'st-major' : r <= 0.5 ? 'st-mid' : r <= 0.75 ? 'st-minor' : '';
}
// 對照遊戲疲勞度分級：赤（0–19）→ 橙（20–29）→ 黃（30–39 輕度疲勞）→ 通常 → キラ。
function condClass(s: ShipView) {
    const tier = condTier(s.cond);
    return tier === 'normal' ? '' : tier;
}
const vitSupply = (s: ShipView) => {
    const pct = (v: number, max: number) => max ? Math.max(0, Math.min(100, Math.round(100 * v / max))) : 100;
    const fp = pct(s.fuel, s.maxFuel), bp = pct(s.bull, s.maxBull);
    const fTitle = `${esc(t('mat.fuel.full'))} ${s.fuel}/${s.maxFuel} (${fp}%)`;
    const aTitle = `${esc(t('mat.ammo.full'))} ${s.bull}/${s.maxBull} (${bp}%)`;
    const bar = (kind: 'fuel' | 'ammo', title: string, value: number) =>
        `<span class="resource-bar ${kind}" role="img" aria-label="${title}" title="${title}">` +
        `<i class="resource-fill" style="width:${value}%"></i><span class="resource-percent">${value}</span></span>`;
    return `<span class="vit-sup resource-pair">${bar('fuel', fTitle, fp)}${bar('ammo', aTitle, bp)}</span>`;
};
const taihaMark = (s: ShipView) => {
    if (s.escaped || s.inDock || stClass(s) !== 'st-major') return '';
    return `<span class="taiha-mark">${esc(t('fleet.heavyDamage'))}</span>`;
};
const taihaHpMark = (s: ShipView) => {
    if (s.escaped || s.inDock || stClass(s) !== 'st-major') return '';
    return `<span class="taiha-hp-mark">${esc(t('fleet.heavyDamage'))}</span>`;
};
const condDisplay = (s: ShipView) => {
    const cond = condClass(s);
    const isTaiha = !s.escaped && !s.inDock && stClass(s) === 'st-major';
    if (!isTaiha) return `<span class="cond ${cond}">${s.cond}</span>`;
    const label = t('fleet.heavyDamage');
    return `<button type="button" class="taiha-cond-toggle cond ${cond}" aria-expanded="false" aria-label="${esc(`${label}：${t('fleet.heavyDamageReveal')}`)}" title="${esc(t('fleet.heavyDamageReveal'))}">${taihaMark(s)}<span class="taiha-cond-value">${s.cond}</span></button>`;
};
const dockMark = (s: ShipView) => {
    if (!s.inDock) return '';
    return `<span class="dock-mark" title="${esc(t('fleet.inDockTitle'))}">${esc(t('fleet.inDock'))}</span>`;
};
const shipStateSlot = (s: ShipView) => {
    const inner = s.escaped ? escapedTag(s) : s.inDock ? dockMark(s) : taihaHpMark(s);
    return inner ? `<span class="ship-state">${inner}</span>` : '';
};
const FLEET_REGULAR_SLOTS = 5;
const battleHpPhaseLabel = (phase: ShipView['battleHpPhase']) =>
    phase === 'nightToDay' ? t('fleet.hpPhaseNightToDay')
        : phase === 'night' ? t('fleet.hpPhaseNight')
            : t('fleet.hpPhaseDay');
// 單隊與連合共用同一組血條與扣血數字（方案 D，見 design-guidelines §7.4.1）。
// 灰條用 span 避開 .st-* .hpbar>i 的損傷色覆寫；讀屏用 .sr-only 整句、畫面數字設 aria-hidden。
function shipHpParts(s: ShipView) {
    const maxhp = s.maxhp;
    const nowPct = maxhp > 0 ? Math.max(0, Math.min(100, (s.hp / maxhp) * 100)) : 100;
    const loss = s.battleHpStart != null && s.battleHpStart > s.hp && maxhp > 0 ? s.battleHpStart - s.hp : 0;
    const beforePct = loss > 0 ? Math.max(0, Math.min(100, (s.battleHpStart! / maxhp) * 100)) : nowPct;
    const phase = loss > 0 ? battleHpPhaseLabel(s.battleHpPhase) : '';
    const title = loss > 0
        ? t('fleet.hpLossTitle', { hp: s.hp, max: maxhp, phase, loss })
        : t('fleet.hpTitle', { hp: s.hp, max: maxhp });
    const sr = loss > 0
        ? t('fleet.hpLossSr', { hp: s.hp, max: maxhp, phase, loss })
        : title;
    const lossBar = loss > 0
        ? `<span class="hp-loss" style="width:max(${beforePct.toFixed(1)}%, calc(${nowPct.toFixed(1)}% + 1.5px))"></span>`
        : '';
    const bar = `<span class="hpbar" aria-hidden="true" title="${esc(title)}">${lossBar}<i style="width:${nowPct.toFixed(1)}%"></i></span>`;
    const tail = `<span class="hp-tail${loss > 0 ? ' has-delta' : ''}${maxhp >= 100 ? ' hp3' : ''}" aria-hidden="true">` +
        `<span class="hp-max">/${maxhp}</span>` +
        `<span class="hp-ghost">−${maxhp}</span>` +
        `${loss > 0 ? `<span class="hp-swap">−${loss}</span>` : ''}</span>` +
        `<span class="sr-only">${esc(sr)}</span>`;
    const value = `<span class="hp-num" aria-hidden="true">${s.hp}</span>${tail}`;
    return { bar, value, title: esc(title) };
}
function shipRow(s: ShipView, _maxSlots: number, marks?: { cls: string }, fleetNo?: number) {
    const hp = shipHpParts(s);
    const st = stClass(s);
    // ★改修與熟練恆佔固定寬度的槽（即使該裝備無改修/熟練也保留空槽），使不同艦艇的
    // 同格數裝備列能等寬對齊。空槽由 CSS 的固定寬度撐出。
    // 未裝備的槽位（該艦真實擁有、但 api_slot 為 -1 的槽）也畫出空 chip 佔位，使裝備數
    // 不同的艦仍以相同槽數對齊（例如 4 格全裝 vs 4 格裝 2 個，兩者裝備列同寬）。飛機槽
    // 即使沒裝備艦載機，容量數字（slotCapacity）依然要顯示，不能因為空著就整個消失。
    const realChips = s.gears.map((g, i) => {
        const note = slotExtraNote(s.mst, i, s.slotCapacityPlus?.[i], g?.count != null);
        return g ? gearChip(g, false, note) : blankChip('chip-empty', false, s.slotCapacity[i], note);
    }).join('');
    // 打洞格（補強增設）不混在一般裝備流裡，改置於列尾、與狀態槽右緣對齊；未裝備時
    // 畫空格但與一般空裝備格區分（brass 虛線呼應已裝備的 .ex 樣式，見 CSS
    // .chip-empty.ex）；該艦根本無打洞能力時放隱形補位格，讓打洞格跨艦垂直對齊。
    const exChip = s.exGear ? gearChip(s.exGear, true)
        : s.exEmpty ? blankChip('chip-empty ex', true)
            : blankChip('chip-pad ex', true);
    const padCount = FLEET_REGULAR_SLOTS - s.gears.length;
    const chips = realChips + blankChip('chip-pad').repeat(Math.max(0, padCount));
    const stateSlot = shipStateSlot(s);
    return `<div class="ship ${st} ${s.escaped ? 'escaped' : ''} ${s.inDock ? 'in-dock' : ''} ${marks?.cls ?? ''}">
      <div class="ship-body">
        <div class="ship-kind-status${stateSlot ? ' has-state' : ''}">
          <span class="stype">${esc(s.stype)}</span>${stateSlot}
        </div>
        <div class="ship-main">
          <div class="ship-identity-row">
            <div class="ship-id"><span class="num">Lv<span class="lv-n">${s.lv}</span></span><span class="grow"${shipNameTitle(s)}>${esc(s.name)}</span>${openingAswBadge(s, { combined: state.combinedFlag > 0 && (fleetNo === 1 || fleetNo === 2), fleetNo })}</div>
          </div>
          <div class="ship-hp">${hp.bar}<span class="hp-pair" title="${hp.title}">${hp.value}</span></div>
          <div class="ship-gear-row"><span class="cond ${condClass(s)}"><span class="cond-spark" aria-hidden="true">✦</span><span class="cond-value">${s.cond}</span></span>${vitSupply(s)}<div class="chips">${chips}${exChip}</div></div>
        </div>
      </div>
    </div>`;
}
function renderExped() {
    if (tab !== 'exped') return;
    expedFleetLabel.textContent = t('fleet.default', { n: currentExpedFleet() + 1 });
    const cat = state.expedCatalog();
    // 選單只在圖鑑載入後、且尚未建立時填充；語言換了也要重建（遠征名、海域標籤與
    // 時間都在選項文字裡，不重建的話整個下拉會停在切換前的語言）。
    if (expedSel.options.length === 0 || expedSelLang !== getLang()) {
        if (cat.length === 0) {
            setHtml(expedCheckEl, `<div class="empty">${t('exped.masterNotLoaded')}</div>`);
            return;
        }
        let area = -1, html = '';
        for (const m of cat) {
            if (m.maparea !== area) {
                if (area !== -1) html += '</optgroup>';
                area = m.maparea;
                // 通常海域同出擊紀錄寫成「1 鎮守府海域」；活動海域（支援遠征）只顯示名稱。
                const areaLabel = area < 10 ? `${area} ${state.mapAreaName(area)}` : state.mapAreaName(area);
                html += `<optgroup label="${esc(areaLabel)}">`;
            }
            const timeStr = m.time ? ` (${Math.floor(m.time / 60)}:${String(m.time % 60).padStart(2, '0')})` : '';
            html += `<option value="${m.id}">[${esc(m.dispNo)}] ${esc(expedDisplayName(m.id, m.name))}${timeStr}</option>`;
        }
        setHtml(expedSel, html + '</optgroup>');
        expedSelLang = getLang();
        // 重建會把選取洗掉：把使用者目前選的遠征選回來，不要因為換語言就跳回第一項。
        if (expedId !== null && expedSel.querySelector(`option[value="${expedId}"]`)) {
            expedSel.value = String(expedId);
        } else {
            expedId = Number(expedSel.value);
        }
    }
    // 切換艦隊時，預設選中該艦隊上次執行/回來的遠征（若已知且存在於選單中）；
    // 同一艦隊內維持使用者目前的選擇，不覆蓋。
    const fleet = currentExpedFleet();
    if (fleet !== expedFleetShown) {
        expedFleetShown = fleet;
        const availableMissionIds = new Set(Array.from(expedSel.options, option => Number(option.value)));
        const fallbackId = expedSel.options.length > 0 ? Number(expedSel.options[0].value) : null;
        const selected = expeditionSelectionForDeck(
            fleet,
            state.lastMissionForDeck(fleet),
            selectedExpedByFleet,
            availableMissionIds,
            fallbackId,
        );
        if (selected !== null) {
            expedId = selected;
            expedSel.value = String(selected);
        }
    }
    if (expedId === null) {
        return;
    }
    const { rows, gsRows, known, rewards, greatSuccess } = state.expedCheck(currentExpedFleet(), expedId);
    const allOk = rows.length > 0 && rows.every(r => r.ok);
    const unchecked = rows.some(r => r.ok === null) && !rows.some(r => r.ok === false);
    const successStatus = unchecked
        ? `<span class="exped-outcome-status dim" aria-label="${esc(t('exped.statUnknown'))}" title="${esc(t('exped.statUnknown'))}">—</span>`
        : allOk
            ? `<span class="exped-outcome-status ok" aria-label="${esc(t('exped.successMet'))}" title="${esc(t('exped.successMet'))}">✓</span>`
            : `<span class="exped-outcome-status ng" aria-label="${esc(t('exped.successNotMet'))}" title="${esc(t('exped.successNotMet'))}">✕</span>`;
    const greatStatus = !greatSuccess || unchecked
        ? `<span class="exped-outcome-status dim">—</span>`
        : !allOk
            ? `<span class="exped-outcome-status dim" aria-label="${esc(t('exped.gsExcluded'))}" title="${esc(t('exped.gsExcluded'))}">—</span>`
            : `<span class="exped-outcome-status gs" aria-label="${esc(t('exped.gsRate', { rate: greatSuccess.rate }))}" title="${esc(greatSuccess.note)}">${t('exped.gsRate', { rate: greatSuccess.rate })}</span>`;

    type ExpeditionResourceAmounts = { fuel: number; bullet: number; steel: number; alum: number };
    const resourceColumns: { file: string; label: string; value: (amounts: ExpeditionResourceAmounts) => number }[] = [
        { file: 'fuel', label: t('mat.fuel.full'), value: amounts => amounts.fuel },
        { file: 'ammo', label: t('mat.ammo.full'), value: amounts => amounts.bullet },
        { file: 'steel', label: t('mat.steel.full'), value: amounts => amounts.steel },
        { file: 'bauxite', label: t('mat.bauxite.full'), value: amounts => amounts.alum },
    ];
    const resourceHeaderHtml = resourceColumns.map(resource =>
        `<th class="exped-resource-head" scope="col" aria-label="${esc(resource.label)}" title="${esc(resource.label)}">${matIconHtml(`mat.${resource.file}`)}</th>`,
    ).join('');
    const emptyResourceCells = () => resourceColumns.map(() =>
        '<td class="exped-resource-value"><span class="exped-value-empty">—</span></td>',
    ).join('');
    const resourceCells = (amounts: ExpeditionResourceAmounts | undefined, showUnverifiedNote = false) => {
        if (!rewards) return emptyResourceCells();
        if (!rewards.amountsVerified) {
            return showUnverifiedNote
                ? `<td class="exped-reward-unverified" colspan="4">${t('exped.rewardAmountUnverified')}</td>`
                : emptyResourceCells();
        }
        if (!amounts) return emptyResourceCells();
        return resourceColumns.map(resource => {
            const title = rewards.bonusActive ? ` title="${esc(t('exped.bonusHint'))}"` : '';
            return `<td class="exped-resource-value"${title}>${resource.value(amounts)}</td>`;
        }).join('');
    };
    const outcomeRow = (label: string, status: string, amounts: ExpeditionResourceAmounts | undefined, unverified = false) => `
        <tr>
            <th class="exped-outcome-label" scope="row"><span class="exped-outcome-name">${label}</span>${status}</th>
            ${resourceCells(amounts, unverified)}
        </tr>`;
    const itemsText = rewards?.items.map(item => `${item.fullName}×${item.max}${item.guaranteed ? ` ${t('exped.gsOnly')}` : ` ${t('exped.randomOnSuccess')}`}`).join(' ') ?? '';
    const itemsHtml = rewards?.items.length ? `
        <div class="exped-items-row" title="${esc(itemsText)}">
            <span class="exped-items-label">${t('exped.items')}</span>
            <div class="exped-items-line">${rewards.items.map(item => `
                <span class="item-reward"><span class="item-name" title="${esc(item.fullName)}">${esc(item.name)}×${item.max}</span><span class="item-note ${item.guaranteed ? 'gs' : 'dim'}">${item.guaranteed ? t('exped.gsOnly') : t('exped.randomOnSuccess')}</span></span>`).join('')}
            </div>
        </div>` : '';
    const yieldGridHtml = `
        <div class="exped-yields">
            <table class="exped-resource-matrix" aria-label="${esc(t('exped.rewardMatrixLabel'))}">
                <colgroup><col class="exped-resource-stub">${resourceColumns.map(() => '<col>').join('')}</colgroup>
                <thead><tr><th class="exped-resource-stub" scope="col"><span class="sr-only">${t('exped.outcome')}</span></th>${resourceHeaderHtml}</tr></thead>
                <tbody>
                    ${outcomeRow(t('exped.success'), successStatus, rewards?.normal, true)}
                    ${outcomeRow(t('exped.greatSuccess'), greatStatus, rewards?.great)}
                </tbody>
            </table>
            ${itemsHtml}
        </div>`;

    const conditionRow = (row: typeof rows[number]) => `
        <div class="check-row ${row.ok === null ? '' : row.ok ? 'ok' : 'ng'}" role="listitem">
            <span class="mark" aria-hidden="true">${row.ok === null ? '—' : row.ok ? '✓' : '✕'}</span>
            <span class="sr-only">${esc(row.ok === null ? row.note ?? '' : t(row.ok ? 'exped.conditionMet' : 'exped.conditionNotMet'))}</span>
            <span class="grow" title="${esc(row.note ?? row.label)}">${esc(row.label)}</span>
            ${row.cur ? `<span class="num${row.ok === false ? ' ng' : ''}"${row.note ? ` title="${esc(row.note)}"` : ''}>${esc(row.cur)}</span>` : ''}
        </div>`;
    const renderTier = (label: string, tierRows: typeof rows, includeNotice = false) => {
        if (tierRows.length === 0 && !includeNotice) return '';
        const unmet = tierRows.filter(row => row.ok === false);
        const unknown = tierRows.filter(row => row.ok === null);
        const met = tierRows.filter(row => row.ok);
        const count = unmet.length > 0
            ? t('exped.unmetCount', { n: unmet.length })
            : t('exped.metCount', { n: met.length });
        return `
            <section class="exped-check-tier" aria-label="${esc(label)}">
                <h3 class="exped-tier-heading"><span>${label}</span><span class="exped-tier-count${unmet.length ? ' has-unmet' : ''}">${count}</span></h3>
                <div class="exped-check-group" role="list">
                    ${includeNotice && !known ? `<div class="exped-warning" role="note"><span aria-hidden="true">!</span>${t('exped.notRecorded')}</div>` : ''}
                    ${[...unmet, ...unknown, ...met].map(conditionRow).join('')}
                </div>
            </section>`;
    };
    const conditionsHtml = `
        <div class="exped-conditions">
            ${renderTier(t('exped.successThreshold'), rows, true)}
            ${renderTier(t('exped.gsThreshold'), gsRows)}
        </div>`;

    setHtml(expedCheckEl, yieldGridHtml + conditionsHtml);
}
expedSel.addEventListener('change', () => {
    expedId = Number(expedSel.value);
    selectedExpedByFleet.set(currentExpedFleet(), expedId);
    renderExped();
});
// 聯合艦隊 407px 雙欄使用精簡裝備格：列面保留圖示與搭載數，改修／熟練度收在 title；
// 增設格滿改另顯示 ★，以便在五格一般裝備加增設格的最窄案例中辨識完整狀態。
// 未裝備槽位也保留空圖示與搭載容量，讓可用空格一眼可辨。
function compactGearRow(s: ShipView) {
    const cgItem = (g: GearView, ex = false, slotNote = '') => {
        const title = `${esc(g.name)}${g.level ? ` ★${g.level}` : ''}${g.alv ? ` »${g.alv}` : ''}${esc(slotCountTitle(g))}${slotNote ? `\n${esc(slotNote)}` : ''}`;
        const ocCls = g.count == null || g.countMax == null ? '' : g.count <= 0 ? 'zero' : g.count < g.countMax ? 'hit' : '';
        const value = g.count != null ? g.count : ex && (g.level ?? 0) >= 10 ? '★' : '';
        return `<span class="cg-item ${g.cat}${ex ? ' ex' : ''}" title="${title}">${gearIconHtml(g.icon, g.short)}${value !== '' ? `<em class="${ocCls}">${value}</em>` : ''}</span>`;
    };
    // class 用 cg-empty（非裸 empty）：面板全域 `.empty,.dim` 有水平 padding，會讓空格
    // 撐寬並使裝備列換行；命名空間化可避免樣式碰撞。
    const cgBlank = (capacity?: number, ex = false, slotNote = '') =>
        `<span class="cg-item cg-empty${ex ? ' ex' : ''}"${slotNote ? ` title="${esc(slotNote)}"` : ''}><span class="g-icon-slot"></span>${capacity ? `<em>${capacity}</em>` : ''}</span>`;
    const slots = s.gears.map((g, i) => {
        const note = slotExtraNote(s.mst, i, s.slotCapacityPlus?.[i], g?.count != null);
        return g ? cgItem(g, false, note) : cgBlank(s.slotCapacity[i], false, note);
    });
    // 補強增設格獨立於一般槽位流之外、固定靠右對齊（同單隊檢視 shipRow 的 exChip
    // 排法）：一般槽位數因艦而異（2-5 格），但五格空母的搭載數也必須保持同一列，
    // 不能讓額外換行把該艦列撐高。用外層 flex（.c-gear）分兩塊：.c-gear-slots
    // 固定單列＋打洞格（flex:none，天然被推到最右）。 */
    const exItem = s.exGear ? cgItem(s.exGear, true) : s.exEmpty ? cgBlank(undefined, true) : '';
    if (slots.length === 0 && !exItem) return '';
    return `<div class="c-gear"><span class="c-gear-slots">${slots.join('')}</span>${exItem}</div>`;
}
function compactShipRow(s: ShipView, marks?: { cls: string; mark: string }, fleetNo?: number) {
    const hp = shipHpParts(s);
    const st = stClass(s);
    const pct = (v: number, max: number) => max ? Math.round(100 * v / max) : 100;
    const fp = pct(s.fuel, s.maxFuel), bp = pct(s.bull, s.maxBull);
    // 燃彈沿用單隊檢視的雙色迷你量表，但去掉數字（寬度不夠），實數移到 title。
    const supply =
        `<span class="c-sup" title="${esc(t('mat.fuel.full'))} ${fp}% ／ ${esc(t('mat.ammo.full'))} ${bp}%">` +
        `<i style="background-image:linear-gradient(to right,var(--mat-fuel) ${fp}%,transparent ${fp}%)"></i>` +
        `<i style="background-image:linear-gradient(to left,var(--mat-ammo-strong) ${bp}%,transparent ${bp}%)"></i></span>`;
    return `<div class="ship c ${st} ${s.escaped ? 'escaped' : ''} ${s.inDock ? 'in-dock' : ''} ${marks?.cls ?? ''}">
      <div class="c-top">
        <div class="c-name">
          <span class="stype">${esc(s.stype)}</span>
          <span class="grow"${shipNameTitle(s)}>${esc(s.name)}${escapedTag(s)}</span>
        </div>
        <span class="c-top-flags">${dockMark(s)}${marks?.mark ?? ''}</span>${openingAswBadge(s, { combined: state.combinedFlag > 0 && (fleetNo === 1 || fleetNo === 2), fleetNo }, true)}${condDisplay(s)}
      </div>
      <div class="c-hp">${hp.bar}
        <span class="c-hp-value" title="${hp.title}">${hp.value}</span>
        <span class="c-aux">${supply}</span>
      </div>
      ${compactGearRow(s)}
    </div>`;
}
// 聯合艦隊：頂部一列「兩隊合計」總覽（Lv／制空／索敵／速力／TP，見
// GameState.combinedSummary），下方第一／第二艦隊左右各佔一欄（不換行堆疊）。
// 每欄自己只留大破警示，數字統計不重複顯示——都在頂部合計列看；未補給只標在編成編號紅框。
// 制空值。熟練度過時（艦載機被擊墜過、但遊戲還沒送過新的裝備資料）時標成估算：
// 值本身照算，只是**可能偏高**——熟練度掉了我們看不到，掉多少也不推算（見
// GameState.alvStale）。虛線底線沿用面板既有的估算視覺語彙（.badge-tag.est）。
function airPowerHtml(air: { min: number; max: number }, stale: boolean) {
    const v = air.min === air.max ? `${air.min}` : `${air.min}~${air.max}`;
    return `<span class="fs-metric fs-air fs-pri"><span class="fs-label" title="${esc(t('fleet.airPower'))}">${t('fleet.airPowerShort')}</span><b class="fs-value${stale ? ' est' : ''}"${stale ? ` title="${esc(t('fleet.airPowerStaleTitle'))}"` : ''}>${v}</b></span>`;
}
function speedTone(speed: string) {
    if (speed === t('speed.fastest')) return 'speed-fastest';
    if (speed === t('speed.fastPlus')) return 'speed-fast-plus';
    if (speed === t('speed.fast')) return 'speed-fast';
    return 'speed-slow';
}
function fleetMetricsHtml(sum: { lvSum: number; air: { min: number; max: number }; airStale: boolean; f33: number; speed: string; tp?: { total: number; gear: number } }, combined = false) {
    const los = `<span class="fs-metric fs-los fs-pri">
        <span class="fs-readout"><span class="fs-label" title="${esc(t('fleet.scouting33'))}">${t('fleet.scouting33Short')}</span><b class="fs-value">${sum.f33.toFixed(1)}</b></span>
        <label class="fs-scale" title="${esc(t('fleet.scoutingMultiplier'))}">
          <span class="sr-only">${t('fleet.scoutingMultiplier')}</span>
          <select class="cn" aria-label="${esc(t('fleet.scoutingMultiplier'))}">${[1, 2, 3, 4].map(x => `<option value="${x}" ${x === cn ? 'selected' : ''}>×${x}</option>`).join('')}</select>
          <i class="fs-scale-chevron" aria-hidden="true"></i>
        </label>
      </span>`;
    const speed = `<span class="fs-metric fs-speed fs-sec ${speedTone(sum.speed)}"><span class="fs-label" title="${esc(t('order.speed'))}">${t('order.speedShort')}</span><b class="fs-value">${sum.speed}</b></span>`;
    const level = `<span class="fs-metric fs-level fs-sec"><span class="fs-label">${t('fleet.lvTotal')}</span><b class="fs-value">${sum.lvSum}</b></span>`;
    const tp = sum.tp
        ? `<span class="fs-metric fs-tp fs-sec" title="${esc(t('fleet.transportTPTitle'))}"><span class="fs-label">${t('fleet.transportTP')}</span><b class="fs-value">${sum.tp.total}</b></span>` : '';
    return `<div class="fs-metrics">${airPowerHtml(sum.air, sum.airStale)}${los}${speed}${level}${tp}</div>`;
}
function renderCombinedFleets() {
    const all = state.fleets();
    const sum = state.combinedSummary(cn);
    const totalHead = `<div class="fsummary combined-total">${fleetMetricsHtml(sum, true)}</div>`;
    const cols = [0, 1].map(i => {
        const f = all[i];
        if (!f) return `<section class="fleet compact"><div class="empty">${t('common.empty')}</div></section>`;
        // 左右位置本身就是第1/第2艦隊，不需要再標一次隊名（沒有警示時整列不佔版面）。
        // 未補給只用編成編號紅框提醒。
        //
        // **大破刻意不在這裡掛徽章**：這一列是「有東西才出現」的條件列，大破一發生就憑空
        // 多長一列、把整排艦往下推，正在盯的那一艘突然換位置。改比照單隊檢視，把警示長在
        // 大破艦自己身上（艦名轉紅，見 index.html 的 .ship.c.st-major .c-top .grow），
        // 不佔版面。出擊中的完整大破警告本來就在出擊分頁，不靠這顆徽章。
        return `<section class="fleet compact">${f.ships.map(s => compactShipRow(s, undefined, i + 1)).join('')}</section>`;
    }).join('');
    setHtml(fleetsEl, `<div class="combined-wrap">${totalHead}<div class="c-fleet-row">${cols}</div></div>`);
}
function renderFleets() {
    if (isCombinedView()) { renderCombinedFleets(); return; }
    const all = state.fleets();
    // 全編成（所有艦隊，非僅目前檢視的分頁）取槽數最大值，讓每艘船的裝備列補到同一
    // 行數／高度——若只算目前顯示的艦隊，切換單隊↔聯合檢視時列高會跳動。
    // 只算一般槽：打洞格已獨立成列尾固定位置（見 shipRow 的 exChip），不佔左側裝備流。
    const maxSlots = FLEET_REGULAR_SLOTS;
    setHtml(fleetsEl, [...view].sort((a, b) => a - b).map(i => {
        const f = all[i];
        if (!f) return '';
        const sum = state.fleetSummary(i, cn);
        // 艦隊區塊不顯示額外的秘書艦／編成標題列，以保留七艘編成的垂直空間；出擊／大破等
        // 即時狀態併入 fsummary 第一行，未補給只用編成編號紅框提醒。
        const { rep, mor, ops } = repairPlansOf(f);
        const summary = sum ? `<div class="fsummary">
            ${ops ? `<div class="fs-ops">${ops}</div>` : ''}
            ${fleetMetricsHtml(sum)}
          </div>` : '';
        const fleetClass = `${f.ships.length === 6 ? ' fleet-six' : ''}${f.ships.length >= 7 ? ' fleet-seven' : ''}${ops ? ' fleet-ops' : ' fleet-no-ops'}`;
        return `<section class="fleet${fleetClass}">${summary}${f.ships.map((s, idx) => shipRow(s, maxSlots, repairMarks(idx, rep, mor), i + 1)).join('')}</section>`;
    }).join(''));
}
fleetsEl.addEventListener('change', e => {
    const sel = (e.target as HTMLElement).closest('select.cn') as HTMLSelectElement | null;
    if (!sel) return;
    cn = Number(sel.value);
    renderFleets();
});
fleetsEl.addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('.dc-op')) {
        saveDcReminder(false, latestSeason().start, 'panel');
        renderFleets();
        return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.taiha-cond-toggle');
    if (!btn || !fleetsEl.contains(btn)) return;
    const revealed = btn.getAttribute('aria-expanded') !== 'true';
    btn.classList.toggle('revealed', revealed);
    btn.setAttribute('aria-expanded', String(revealed));
});
// 中隊疲勞標記：遊戲內是三段（內部 cond 30–46 無標記／20–29 黃臉／0–19 紅臉），封包給的
// `api_cond` 是換算好的**顯示碼**（0=全滿／1=輕度疲勞（遊戲同樣不顯示標記）／2=橙／3=赤，
// 四份真封包定案，見 GameState.lbasCondState），故這裡只是換符號、不含任何判定。
// 用**表情**而非「疲勞」二字的理由：(a) 零 i18n（符號不必進三語字典）、(b) 中隊改 2×2
// 雙欄後欄寬只剩一半，兩個漢字要吃掉中隊名約 33px。
// ⚠️ **必須是內聯 SVG**：面板其他圖示走 `<img src>`，SVG 是獨立文件、吃不到外部 CSS，
// 那條路無法用 currentColor 沿用既有的 `.cond-tired`／`.cond-exhausted` 語意色。
// 造型本身也要帶階序（不只靠顏色，色覺障礙者才分得出）：黃臉平眼平嘴、紅臉閉眼苦笑。
const condFaceSvg = (kind: 'tired' | 'exhausted') =>
    `<svg class="cond-face" viewBox="0 0 16 16" aria-hidden="true">` +
    `<circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.3"/>` +
    (kind === 'tired'
        ? `<circle cx="5.6" cy="6.5" r=".95" fill="currentColor"/><circle cx="10.4" cy="6.5" r=".95" fill="currentColor"/>` +
        `<path d="M5.3 10.6h5.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/>`
        : `<path d="M4.4 6.3l2.2 1.2M11.6 6.3l-2.2 1.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/>` +
        `<path d="M5.3 11.4q2.7-2.6 5.4 0" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/>`) +
    `</svg>`;
/**
 * 疲勞標記的 markup。未知狀態畫不出對應表情，維持原始值文字。
 * `hint` 是資料時間說明——疲勞值是觀測當下的快照、遊戲回復時不推封包，故標記還在
 * 不代表「此刻」還疲勞（只代表還不能斷定已回復），這件事要講在 title 裡。
 */
function condMarkHtml(
    kind: ReturnType<GameState['lbasCondState']>,
    label: string,
    hint = '',
    certainty: ReturnType<GameState['lbasCondCertaintyNow']> = 'certain',
): string {
    if (!label) return '';
    const title = esc(hint ? `${label}\n${hint}` : label);
    // 輕度疲勞（cond 1）：**遊戲本身不顯示標記**，所以這裡只給一顆很安靜的空心點，
    // 不畫臉也不用警示色——它的用途是「還沒到黃臉、但已經不是全滿」（KC3Kai 同樣分這兩種）。
    if (kind === 'mild') {
        return `<span class="sq-cond mild" title="${title}"><i class="cond-dot"></i></span>`;
    }
    if (kind === 'tired' || kind === 'exhausted') {
        // `unsure`＝可能已回復但不能斷定（見 GameState.lbasCondCertaintyNow）：淡化表現，
        // 不把「還不能斷定」畫成跟「確定還在疲勞」一樣的實心臉。標記仍然留著——
        // 拿掉才是危險方向（把仍疲勞的中隊謊報成正常）。
        const unsure = certainty === 'possiblyRecovered' ? ' unsure' : '';
        // label 仍掛在 title 上：符號不佔版面地保留既有的 i18n 說明與可及性
        return `<span class="sq-cond face cond-${kind}${unsure}" title="${title}">${condFaceSvg(kind)}</span>`;
    }
    return `<span class="sq-cond cond-${kind}" title="${title}">${esc(label)}</span>`;
}
function renderAirBases() {
    const bases = state.airBases_();
    if (bases.length === 0) {
        setHtml(airBasesEl, `<div class="empty">${t('lbas.noData')}</div>`);
        return;
    }
    const areas = [...new Set(bases.map(b => b.areaId))].sort((a, b) => b - a);
    if (selectedLbasArea === null || !areas.includes(selectedLbasArea)) {
        selectedLbasArea = areas[0]!;
    }
    // 英文大區名較長，407px 內與活動海域並列會被擠出；分頁改用 wiki 慣用的 World n，
    // 完整名稱放 title，選中海域的完整名稱另由下方標題呈現。
    const tabLabel = (a: number) => getLang() === 'en' && a < 10 ? `World ${a}` : state.mapAreaName(a);
    let html = `<div class="ab-tabs">` + areas.map(a =>
        `<button data-area="${a}" class="${a === selectedLbasArea ? 'on' : ''}" title="${esc(state.mapAreaName(a))}">${esc(tabLabel(a))}</button>`
    ).join('') + `</div>`;
    const maintenanceLevel = state.airBaseMaintenanceLevel(selectedLbasArea);
    const maintenance = maintenanceLevel == null ? '' :
        `<span class="ab-maintenance" title="${esc(t('lbas.maintenanceTitle'))}">${esc(t('lbas.maintenance', { n: maintenanceLevel }))}</span>`;
    html += `<h3 class="ab-area-label"><span>${esc(state.mapAreaName(selectedLbasArea))}</span>${maintenance}</h3>`;
    for (const ab of bases.filter(b => b.areaId === selectedLbasArea)) {
        const actCls = `act-${Math.min(ab.actionKind, 4)}`;
        const actLabel = state.actionLabel(ab.actionKind);
        // 疲勞快照的年齡：標記還在只代表「還不能斷定已回復」，不是「此刻確定疲勞」
        const condAsOfHint = ab.condAsOf == null ? ''
            : t('lbas.cond.asOf', { n: Math.max(0, Math.floor((Date.now() - ab.condAsOf) / 60_000)) });
        const airStr = ab.airPower.min === ab.airPower.max
            ? `${ab.airPower.min}` : `${ab.airPower.min}~${ab.airPower.max}`;
        // 抬頭列＋中隊 2×2（見 index.html「基地航空隊」段的版面硬約束）：一個海域最多
        // 三隊、一隊最多四個中隊，三隊必須不捲動就看得完。
        html += `<div class="ab-card">
          <div class="ab-head1">
            <span class="ab-name">${esc(ab.name)}</span>
            <span class="ab-inline-stats">${t('fleet.airPower')} <b>${airStr}</b> · ${t('lbas.radius')} <b>${ab.distance}</b></span>
            <span class="grow"></span>
            <span class="ab-action ${actCls}">${actLabel}</span>
          </div>
          <div class="ab-sq-grid">`;
        for (const sq of ab.squadrons) {
            if (sq.state !== 1) {
                html += `<div class="ab-sq empty-sq"><span class="sq-name">${t('lbas.notDeployed')}</span></div>`;
                continue;
            }
            // 疲勞一律走「經過時間修正後」的狀態（見 GameState.lbasCondStateNow）；
            // 被判定為必定已回復時整個標記不顯示，與遊戲畫面對齊。
            const condState = state.lbasCondStateNow(sq.cond, ab);
            const condLabel = state.lbasCondLabelOf(condState, sq.cond);
            const condCertainty = state.lbasCondCertaintyNow(sq.cond, ab);
            // 「可能已回復」只在真的不能斷定時才講，確定還在疲勞時講會變成雜訊
            const condHint = [
                condAsOfHint,
                condCertainty === 'possiblyRecovered' ? t('lbas.cond.maybeRecovered') : '',
            ].filter(Boolean).join('\n');
            const depleted = sq.count < sq.maxCount;
            html += `<div class="ab-sq">
              <span class="sq-chip ${sq.cat}" title="${esc(sq.name)}${sq.level ? ` ★${sq.level}` : ''}${sq.alv ? ` »${sq.alv}` : ''}">${gearIconHtml(sq.icon, sq.short)}${sq.alv ? alvU(sq.alv) : ''}${sq.level ? `<b>${impMark(sq.level)}</b>` : ''}</span>
              <span class="sq-name" title="${esc(sq.name)}">${esc(sq.name)}</span>
              <span class="sq-count ${depleted ? 'depleted' : ''}">${sq.count}/${sq.maxCount}</span>
              ${condMarkHtml(condState, condLabel, condHint, condCertainty)}
            </div>`;
        }
        html += '</div></div>';
    }
    setHtml(airBasesEl, html);
}
airBasesEl.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (b && b.dataset.area) {
        selectedLbasArea = Number(b.dataset.area);
        renderAirBases();
        photo.refresh();
    }
});
function renderAll() {
    // 一般／調度分頁只在顯示中才重繪；切入時 setTab 會補畫（全船排序與國籍計算不必每筆封包都跑）。
    renderHeader(); renderTabs();
    if (tab === 'general') renderGeneral();
    renderFleetNav(); renderFleets(); renderExped(); renderSortie(); renderFactory();
    if (tab === 'order') renderOrder();
    if (showLbas) renderAirBases();
    photo.refresh();
}
// 演習對手清單的面板資料。清單換輪後（03:00／15:00 JST）不可考，回 null。
function practiceRows(now: number): PracticeRow[] | null {
    const list = state.practiceList_();
    if (!list || practiceRound(list.ts) !== practiceRound(now)) return null;
    // 結算後（回港前）該對手已有評價，不再標「交戰中」。
    const current = state.battleInfo?.hasResult ? null : state.practiceBattle_()?.opponent ?? null;
    return list.opponents.map((o, i) => ({
        name: o.name,
        level: o.level,
        rank: o.rank,
        flagshipName: o.flagship ? state.shipName(o.flagship) : '',
        stype: o.flagship ? state.shipStypeLabel(o.flagship) : '',
        comment: o.comment,
        medals: o.medals,
        // api_state 1–6＝E–S（samples/practice-list-after-battles.json）；清單之後的結算優先。
        result: o.localRank ?? (o.state > 0 ? ['E', 'D', 'C', 'B', 'A', 'S'][o.state - 1] ?? '?' : o.fought ? '?' : null),
        current: i === current,
    }));
}

// ── 節點曾遇敵編成（駛入下一點、戰鬥封包未到時取代戰況區）──────────────────────
// 先畫殼（讀取中），再非同步讀 db.sorties；同一個 key 已讀過就直接沿用快取，重繪時保留既有
// DOM（分歧分頁選擇與捲動位置）。key 含出擊識別、節點序號、候選節點、難度、段數與語言。
interface EncounterPlan {
    key: string;
    map: string;
    event: boolean;
    difficulty: number;
    gaugeNum?: number;
    nodes: { id: number; letter: string }[];
    kindLabel: string;
    preview: { shipIds: number[] }[];
}
const sortieIds = new WeakMap<object, number>();
let sortieIdSeq = 0;
let encounterCache: { key: string; html: string } | null = null;
let encounterLoadingKey: string | null = null;
const encounterNames = (): EncounterNames => ({
    shipName: mst => state.shipName(mst),
    shipStype: mst => state.shipStype(mst),
    shipStypeLabel: mst => state.shipStypeLabel(mst),
    enemyTier: mst => state.enemyTier(mst),
    formationLabel: id => t(FORMATION_KEYS[id] || 'form.unknown'),
    formationSvg: id => formationSvgHtml(id),
});
/** 戰鬥點或能動分歧回 plan；非戰鬥點回節點說明 HTML。 */
function encounterPlan(sortie: SortieInfoView): EncounterPlan | string | null {
    const last = sortie.nodes[sortie.nodes.length - 1];
    if (!last) return null;
    const letterOf = (id: number) => String(getEdgeLetter(sortie.mapArea, sortie.mapNo, id));
    const kindKey = isBossNode(last) ? 'node.boss' : nodeKindKey(last.eventId, last.eventKind);
    const kindLabel = t(kindKey ?? 'node.battle');
    const ids = last.selectCells?.length ? last.selectCells : [last.id];
    if (!last.selectCells?.length && kindKey && (kindKey === NODE_KIND_KEYS.branch || NON_BATTLE_NODE_KINDS.has(kindKey))) {
        return encountersNodeOnlyHtml(letterOf(last.id), kindLabel, t('sortie.encNonBattleBody'));
    }
    if (!sortieIds.has(sortie)) sortieIds.set(sortie, ++sortieIdSeq);
    const map = `${sortie.mapArea}-${sortie.mapNo}`;
    const event = isEventWorld(sortie.mapArea);
    const difficulty = event ? state.currentMapGauge()?.selectedRank ?? 0 : 0;
    const gaugeNum = event ? sortie.gaugeAtStart?.gaugeNum : undefined;
    return {
        key: [sortieIds.get(sortie), sortie.nodes.length, map, ids.join(','), difficulty, gaugeNum ?? '', getLang()].join('|'),
        map, event, difficulty, gaugeNum,
        nodes: ids.map(id => ({ id, letter: letterOf(id) })),
        kindLabel,
        preview: last.selectCells?.length ? [] : last.enemyPreview ?? [],
    };
}
async function loadEncounterHtml(plan: EncounterPlan): Promise<string> {
    const [rows, bills] = await Promise.all([
        db.sorties.filter(r => r.map === plan.map && plan.nodes.some(n => n.id === r.node)).toArray(),
        plan.event ? db.sortieBills.where('map').equals(plan.map).toArray() : Promise.resolve([]),
    ]);
    const difficultyOf = new Map(bills.map(b => [b.sortieKey, b.difficulty]));
    const names = encounterNames();
    const diffText = plan.difficulty > 0 ? diffLabel(plan.difficulty) : '';
    return encountersBodyHtml({
        targets: plan.nodes.map(n => ({
            nodeId: n.id,
            letter: n.letter,
            summary: summarizeEncounters(rows, {
                map: plan.map, node: n.id, event: plan.event, difficulty: plan.difficulty,
                ...(plan.gaugeNum === undefined ? {} : { gaugeNum: plan.gaugeNum }),
            }, key => difficultyOf.get(key), p => encounterVisibleKey(p, names)),
        })),
        kindLabel: plan.kindLabel,
        preview: plan.preview,
        scope: summary => encounterScopeLabel(summary, diffText, plan.gaugeNum),
        names,
        now: Date.now(),
    });
}
function encounterSectionHtml(sortie: SortieInfoView): string {
    const plan = encounterPlan(sortie);
    const body = typeof plan === 'string' ? plan
        : !plan ? ''
            : encounterCache?.key === plan.key ? encounterCache.html
                : `<p class="s-enc-empty-msg">${esc(t('sortie.encLoading'))}</p>`;
    const keyAttr = plan && typeof plan !== 'string' ? ` data-enc-key="${esc(plan.key)}"` : '';
    // 選陣形前沒有任何系統訊號：系統列整排以未發動狀態占位，維持 283.8px 版面不跳動。
    return `<div class="s-encounters"${keyAttr}>${body}</div>
        <div class="s-action-rail with-system">
          <div class="s-system-rail" aria-hidden="true">
            <div class="s-system-signal support off">${supportAircraftHtml('none')}<span class="s-system-copy"><span class="s-system-label">${esc(t('sortie.supportRailNone'))}</span></span></div>
            <div class="s-system-signal lbas off">${lbasAircraftHtml()}<span class="s-system-copy"><span class="s-system-label">${esc(t('sortie.lbas'))}</span></span></div>
            <div class="s-system-signal search off">${searchRadarHtml()}<span class="s-system-copy"></span></div>
            <div class="s-system-signal contact off"><span class="s-system-glyph contact-none">—</span></div>
            <div class="s-system-signal aaci off">${aaciGunHtml()}<span class="s-system-copy"><span class="s-system-label">${esc(t('sortie.aaciRail'))}</span></span></div>
          </div>
          ${sortieDropSlotHtml('', [])}
        </div>`;
}
/** 重繪後：同一個 key 沿用舊節點（保留分頁與捲動）；尚未讀過就非同步讀取後填入。 */
function syncEncounterDom(sortieEl: HTMLElement, previous: HTMLElement | null) {
    const el = sortieEl.querySelector<HTMLElement>('.s-encounters[data-enc-key]');
    if (!el) return;
    const key = el.dataset.encKey!;
    if (previous && previous.dataset.encKey === key && encounterCache?.key === key) {
        el.replaceWith(previous);
        return;
    }
    if (encounterCache?.key === key || encounterLoadingKey === key) return;
    const plan = state.sortieInfo ? encounterPlan(state.sortieInfo) : null;
    if (!plan || typeof plan === 'string' || plan.key !== key) return;
    encounterLoadingKey = key;
    loadEncounterHtml(plan)
        .then(html => { encounterCache = { key, html }; })
        .catch(e => {
            console.warn('[Fleet Chronometer] 節點曾遇敵編成讀取失敗', e);
            encounterCache = { key, html: `<p class="s-enc-empty-msg">${esc(t('sortie.encError'))}</p>` };
        })
        .finally(() => {
            if (encounterLoadingKey === key) encounterLoadingKey = null;
            const target = document.querySelector<HTMLElement>(`#battle-content .s-encounters[data-enc-key="${CSS.escape(key)}"]`);
            if (target && encounterCache?.key === key) setHtml(target, encounterCache.html);
        });
}

function renderSortie() {
    if (tab !== 'sortie') return;
    const info = state.battleInfo;
    const sortie = state.sortieInfo;
    const sortieEl = document.getElementById('battle-content')!;
    // 不在出擊時，出擊分頁就是演習畫面：演習戰鬥中顯示戰況，其餘時間顯示本輪對手清單。
    const practice = sortie ? null : state.practiceBattle_();
    const now = Date.now();
    const rows = sortie ? null : practiceRows(now);
    if (!sortie && !(practice && info)) {
        renderedBattleEngagementId = null;
        openTacticalCard = null;
        setHtml(sortieEl, practiceListHtml(rows, idleMarks(state, now).practice, formatTime(nextPracticeReset(now), false),
            rows ? state.practiceList_()?.createKind ?? null : null));
        return;
    }
    // 以 GameState 的交戰識別值判斷是否仍在同一場交戰：同場原地修補 DOM，保留既有的戰術卡
    // 節點（原生維持 hover／tac-dismissed／捲動／焦點）；換場時整塊重建並清空展開狀態。
    const engagementId = state.battleEngagementId();
    const sameEngagement = engagementId !== null && engagementId === renderedBattleEngagementId;
    if (!sameEngagement) openTacticalCard = null;
    let html = '<div class="sortie-container">';
    html += sortie
        ? sortieHeaderHtml(state, sortie)
        // 演習：標頭換成對手與本輪五場的記號；演習沒有海域、量表與節點。
        : practiceBattleHeadHtml(rows, practice?.opponent ?? null);
    if (info) {
        const battle = sortieBattleHtml(state, info, !!sortie, taihaDetailsHidden, openTacticalCard);
        html += battle.html;
        openTacticalCard = battle.openTacticalCard;
    } else if (sortie) {
        html += encounterSectionHtml(sortie);
    }
    html += '</div>';
    if (!info) openTacticalCard = null;
    const previousEncounters = sortieEl.querySelector<HTMLElement>('.s-encounters[data-enc-key]');
    if (!sameEngagement || !patchSortieInPlace(sortieEl, html)) {
        setHtml(sortieEl, html);
    }
    syncEncounterDom(sortieEl, previousEncounters);
    renderedBattleEngagementId = engagementId;
    syncOpenTacticalCardDom();
}
// 待驗證封包（自動擷取）：顯示清單＋一鍵複製完整 JSON，取代手動翻 Network 面板。
// 見 utils/state.ts 的 wantedTag() 與 docs/engineering/capture.md「待驗證封包的擷取」。
//
// **擷取有上限**：db.wanted 引用的 raw event 會被 M6 裁剪永久保護（見
// utils/event-pruning.ts 的 protectedEventIds），一筆待驗證紀錄＝一整包原始封包永遠留在
// IndexedDB。無上限的分支（自軍聯合艦隊、支援艦隊、友軍艦隊…）每次出擊都會命中，
// 長期下來就是無界成長，而且被保護的事件連帶拖住裁剪。
// 取捨：**不動「wanted 保護 raw event」的語意**（那是「複製 JSON」拿得到原始內容的唯一
// 保證），改為限制新增＋提供刪除。上限只是「同一種現象留幾份樣本」——驗證封包格式 3 份
// 就夠了，刪掉舊的即可再擷取新的，而且達上限時清單會明說，不靜靜略過。
const WANTED_TAG_LIMIT = 5;
const WANTED_TOTAL_LIMIT = 50;
/** 上次擷取是否因為達上限而略過（達上限要說出來，不能靜靜不擷取）。 */
let wantedSkipped = false;
/**
 * 開發用：把資料存成 JSON 檔案觸發瀏覽器下載（落地到使用者的預設下載資料夾，一般是
 * `~/Downloads/`）。用 Blob＋`<a download>` 即可，不需要 `downloads` 權限
 * （見 AGENTS.md 硬約束 7 權限精簡）；只在 `isDebugUiEnabled()` 的呼叫路徑上使用。
 */
function downloadJson(filename: string, data: unknown) {
    try {
        downloadBlob(filename, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    } catch (e) {
        console.warn('[Fleet Chronometer] 自動存檔失敗', filename, e);
    }
}
/** 檔名不可用字元（含路徑分隔符）一律換成底線，中日文與其餘符號原樣保留。 */
const sanitizeFilename = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_');
async function captureWanted(eventId: number, tag: string, ts: number, path: string) {
    try {
        const [total, sameTag] = await Promise.all([
            db.wanted.count(),
            db.wanted.where('tag').equals(tag).count(),
        ]);
        if (total >= WANTED_TOTAL_LIMIT || sameTag >= WANTED_TAG_LIMIT) {
            wantedSkipped = true;
            console.warn('[Fleet Chronometer] 待驗證資料已達上限，未擷取', tag, path);
        } else {
            await db.wanted.add({ eventId, tag, ts, path });
            // 落地即自動存檔，不必再靠清單裡的「複製 JSON」手動取用——這是唯一取得完整
            // req/api 的即時管道；db.wanted 列表仍保留供之後管理／補救重存。
            const row = await db.events.get(eventId).catch(() => undefined);
            if (row) {
                downloadJson(`kc-wanted_${sanitizeFilename(tag)}_${sanitizeFilename(path)}_${ts}.json`,
                    { tag, path, ts, req: row.req ?? {}, api: row.api });
            }
        }
    } catch (e) {
        // 擷取樣本失敗不能連累事件消費（那會讓 pump 停掉）：只記錄，不往外拋。
        console.warn('[Fleet Chronometer] 待驗證資料擷取失敗', e);
    }
    await renderWanted().catch(() => { });
}
async function renderWanted() {
    const [rows, total] = await Promise.all([
        db.wanted.orderBy('id').reverse().limit(30).toArray(),
        db.wanted.count(),
    ]);
    const list = rows.map(r => `
      <div class="wanted-row">
        <span class="wanted-tag">${esc(r.tag)}</span>
        <span class="grow wanted-path">${esc(r.path)}　${formatTime(r.ts)}</span>
        <button data-copy="${r.eventId}">${t('wanted.copyJson')}</button>
        <button class="wanted-del" data-del="${r.id}" title="${esc(t('wanted.deleteTitle'))}">${t('wanted.delete')}</button>
      </div>`).join('');
    // 上限與清理入口一律顯示：使用者要能看出「為什麼沒再擷取」與「怎麼讓它再擷取」。
    const foot = rows.length ? `
      <div class="wanted-foot">
        <span class="grow">${esc(t('wanted.count', { n: total, max: WANTED_TOTAL_LIMIT, perTag: WANTED_TAG_LIMIT }))}</span>
        <button data-clear="1">${t('wanted.clearAll')}</button>
      </div>` : '';
    const skipped = wantedSkipped ? `<div class="wanted-foot warn">${esc(t('wanted.limitHit'))}</div>` : '';
    setHtml(wantedEl, (list || `<div class="empty">${t('wanted.empty')}</div>`) + skipped + foot);
}
/** 按鈕短暫顯示結果文字後復原（複製成功／原始事件已不在／複製失敗共用）。 */
// 連點時原標籤只在第一次記下、計時器重設，暫態文字不會被當成原標籤存回去。
const flashTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
function flashButton(btn: HTMLButtonElement, text: string, ok: boolean) {
    const original = btn.dataset.origLabel ??= btn.textContent ?? '';
    btn.textContent = text;
    btn.classList.toggle('copied', ok);
    btn.classList.toggle('failed', !ok);
    clearTimeout(flashTimers.get(btn));
    flashTimers.set(btn, setTimeout(() => {
        btn.textContent = original;
        delete btn.dataset.origLabel;
        btn.classList.remove('copied', 'failed');
    }, ok ? 1500 : 3000));
}
wantedEl.addEventListener('click', async e => {
    const target = e.target as HTMLElement;
    const del = target.closest('button[data-del]') as HTMLButtonElement | null;
    if (del) {
        // 刪除待驗證紀錄＝解除它對那筆 raw event 的保護，之後的裁剪就能把封包收走（本意如此）。
        await db.wanted.delete(Number(del.dataset.del)).catch(err =>
            console.warn('[Fleet Chronometer] 待驗證資料刪除失敗', err));
        wantedSkipped = false;
        await renderWanted().catch(() => { });
        return;
    }
    if (target.closest('button[data-clear]')) {
        if (!confirm(t('wanted.clearConfirm'))) return;
        await db.wanted.clear().catch(err => console.warn('[Fleet Chronometer] 待驗證資料清除失敗', err));
        wantedSkipped = false;
        await renderWanted().catch(() => { });
        return;
    }
    const btn = target.closest('button[data-copy]') as HTMLButtonElement | null;
    if (!btn) return;
    const row = await db.events.get(Number(btn.dataset.copy)).catch(() => undefined);
    // 原始事件不在了（極端情況：紀錄剛好在保護生效前被裁剪，或使用者匯入過備份）。
    // 靜靜沒反應會讓人以為是按鈕壞了，這裡直接在按鈕上講明。
    if (!row) { flashButton(btn, t('wanted.gone'), false); return; }
    // 連 req 一起複製：部分端點（如 api_req_kousyou/remodel_slot）的請求欄位名
    // （api_slot_id/api_certain_flag 等）仍未驗證，只複製 api 回應會漏掉這些。
    // req 為空物件（GET 型或無表單資料）時仍照複製，維持格式一致。
    try {
        await navigator.clipboard.writeText(JSON.stringify({ req: row.req ?? {}, api: row.api }, null, 2));
    } catch (err) {
        console.warn('[Fleet Chronometer] 待驗證資料複製失敗', err);
        flashButton(btn, t('wanted.copyFailed'), false);
        return;
    }
    flashButton(btn, t('wanted.copied'), true);
});
// ── 擷取延遲量測（開發用）──────────────────────
// 量測值只在面板記憶體中，面板關閉即消失；完整報告由「複製量測結果」一次產生。
// 計數只更新文字，不重繪按鈕（量測期間使用者可能正要點複製）。
const IN_FLIGHT_TIMING_LIMIT = 500;
const TIMING_RECORD_LIMIT = 5000;
const inFlightTimings = new Map<number, CaptureTiming>();
let timingRecords: CaptureTimingRecord[] = [];
let timingStartedAt = Date.now();
let timingIncomplete = 0;
let timingDropped = 0;
function finishTiming(id: number, path: string) {
    const timing = inFlightTimings.get(id);
    if (!timing) return;
    inFlightTimings.delete(id);
    timing.rendered = wallNow();
    requestAnimationFrame(() => {
        timing.painted = wallNow();
        const record = toTimingRecord(path, timing);
        if (!record) { timingIncomplete++; updateTimingCount(); return; }
        timingRecords.push(record);
        if (timingRecords.length > TIMING_RECORD_LIMIT) {
            timingRecords.shift();
            timingDropped++;
        }
        updateTimingCount();
    });
}
function updateTimingCount() {
    const el = timingEl.querySelector('.timing-count');
    if (el) el.textContent = t('timing.count', { n: timingRecords.length });
}
function mountTiming() {
    if (!isDebugUiEnabled()) return;
    setHtml(timingEl, `
      <div class="wanted-foot">
        <span class="grow timing-count"></span>
        <button data-timing="copy" title="${esc(t('timing.copyTitle'))}">${esc(t('timing.copy'))}</button>
        <button data-timing="reset">${esc(t('timing.reset'))}</button>
      </div>`);
    updateTimingCount();
}
function relabelTiming() {
    if (!isDebugUiEnabled()) return;
    const copy = timingEl.querySelector<HTMLButtonElement>('button[data-timing="copy"]');
    const reset = timingEl.querySelector<HTMLButtonElement>('button[data-timing="reset"]');
    if (copy) { copy.textContent = t('timing.copy'); copy.title = t('timing.copyTitle'); }
    if (reset) reset.textContent = t('timing.reset');
    updateTimingCount();
}
timingEl.addEventListener('click', async e => {
    const btn = (e.target as HTMLElement).closest('button[data-timing]') as HTMLButtonElement | null;
    if (!btn) return;
    if (btn.dataset.timing === 'reset') {
        if (!confirm(t('timing.resetConfirm'))) return;
        timingRecords = [];
        inFlightTimings.clear();
        timingStartedAt = Date.now();
        timingIncomplete = 0;
        timingDropped = 0;
        updateTimingCount();
        return;
    }
    const report = formatTimingReport(timingRecords, {
        version: browser.runtime.getManifest().version,
        userAgent: navigator.userAgent,
        startedAt: timingStartedAt,
        now: Date.now(),
        incomplete: timingIncomplete,
        dropped: timingDropped,
        formatDateTime: ts => formatDateTime(ts),
    });
    try {
        await navigator.clipboard.writeText(report);
    } catch (err) {
        console.warn('[Fleet Chronometer] 量測結果複製失敗', err);
        flashButton(btn, t('wanted.copyFailed'), false);
        return;
    }
    flashButton(btn, t('wanted.copied'), true);
});
mountTiming();
// ── 工廠分頁 ──────────────────────────────
// 最新開發/改修結果看板（state 內存，跨 session 由事件重播還原）＋歸檔紀錄
// （db.factory，同 sorties 設計：獨立於事件裁剪、永久保留）。名稱一律渲染時經
// state 解析（master id → 當前語言譯名），語言切換即時生效、舊紀錄也跟著換。
const MAT_KEYS = ['mat.fuel', 'mat.ammo', 'mat.steel', 'mat.bauxite', 'mat.torch', 'mat.drum', 'mat.devmat', 'mat.screw'];
// 資材消耗列：只列有消耗的項目（圖示＋數字），順序固定燃彈鋼鋁→消耗材
const usedHtml = (used: number[] | undefined) =>
    (used ?? []).map((v, i) => v > 0 && MAT_KEYS[i]
        ? `<span class="f-res" title="${esc(t(MAT_KEYS[i] + '.full'))}">${matIconHtml(MAT_KEYS[i])}<b>${v}</b></span>` : '')
        .join('');
// 開發結果/改修對象 chip：mst=-1（開發失敗）用文字標示；圖示經 gearIconId 反查
// （開發失敗沒有裝備實例，不能走 gearOf）
const facGearHtml = (mst: number | undefined) => {
    if (!mst || mst <= 0) return `<span class="f-fail">${t('factory.devFail')}</span>`;
    const name = state.gearName(mst);
    return `${gearIconHtml(state.gearIconId(mst), '')}<span title="${esc(name)}">${esc(name)}</span>`;
};
// 看板（同步、無 DB 存取）：秒針 interval 會定時重畫（建造渠倒數用），與紀錄查詢分離
function renderFactoryLive() {
    if (tab !== 'factory') return;
    let live = '';
    const dev = state.lastDevelop;
    if (dev) {
        live += `<div class="fac-card"><h4>${t('factory.latestDevelop')}<span class="grow"></span>${usedHtml(dev.used)}</h4>` +
            dev.results.map(r => `<div class="fac-result-row">${facGearHtml(r.mst)}</div>`).join('') +
            '</div>';
    }
    const imp = state.lastImprove;
    if (imp) {
        const okStr = imp.success
            ? `<span class="f-ok">${t('factory.improveOk')}</span>`
            : `<span class="f-ng">${t('factory.improveNg')}</span>`;
        live += `<div class="fac-card"><h4>${t('factory.latestImprove')}<span class="grow"></span>${usedHtml(imp.used)}</h4>
            <div class="fac-result-row">${facGearHtml(imp.gearMst)}
                <span class="f-lv">★${imp.levelBefore}→★${imp.levelAfter}</span>
                ${imp.certain ? `<span class="badge">${t('factory.certain')}</span>` : ''}${okStr}</div></div>`;
    }
    const rem = state.lastRemodel;
    if (rem) {
        const step = remodelStep(state, rem.fromMst);
        const fromName = state.shipName(rem.fromMst);
        const toMst = rem.toMst || step?.to || 0;
        const toName = toMst > 0 ? state.shipName(toMst) : '';
        const remMat = (key: string, amount: number | undefined, est: boolean) => amount && amount > 0
            ? `<span class="f-res" title="${esc(est ? `${t(key + '.full')}（${t('ov.glEst')}）` : t(key + '.full'))}">${matIconHtml(key)}<b>${est ? '≈' : ''}${amount}</b></span>`
            : '';
        const remHead = step
            ? [
                remMat('mat.ammo', step.cost.ammo, false),
                remMat('mat.steel', step.cost.steel, false),
                remMat('mat.torch', step.cost.torch, true),
                remMat('mat.devmat', step.cost.devmat, true),
                remMat('mat.screw', step.cost.screw, true),
            ].join('')
            : `<span class="f-res" title="${esc(t('ov.remodelUnknownTip'))}">${esc(t('ov.glUnknown'))}</span>`;
        const remItems = step ? remodelItemEntries(state, step.cost) : [];
        const remItemsHtml = remItems.length
            ? `<div class="fac-result-row fac-remodel-items">${remItems.map(item =>
                `<span${item.estimated ? ` title="${esc(t('ov.glEstTitle'))}"` : ''}>${item.estimated ? '≈' : ''}${esc(item.label)} ×${item.count}</span>`).join(esc(t('ui.listSep')))}</div>`
            : '';
        live += `<div class="fac-card"><h4>${t('factory.latestRemodel')}<span class="grow"></span>${remHead}</h4>
            <div class="fac-result-row"><span title="${esc(fromName)}">${esc(fromName)}</span>${toName ? `<span class="f-lv">→</span><span title="${esc(toName)}">${esc(toName)}</span>` : ''}</div>${remItemsHtml}</div>`;
    }
    // 建造中的渠（與一般分頁同資料）：工廠分頁自成一格，不用切回一般分頁看倒數
    const kd = state.kdocks();
    if (kd.length) {
        live += `<div class="fac-card"><h4>${t('factory.buildingDocks')}</h4>` + kd.map(k => `
          <div class="fac-result-row">
            <span class="grow" title="${esc(k.ship)}">${esc(k.ship)}</span>
            <span class="badge">${k.state === 3 ? t('kdock.complete') : fmt(k.completeAt)}</span>
          </div>`).join('') + '</div>';
    }
    setHtml(facLiveEl, live || `<div class="empty">${t('factory.noLive')}</div>`);
}
// 歷史紀錄清單（開發/建造/改修）已移至「鎮守府情報總括」分頁（讀 db.factory）；
// 面板只留這份「當下」看板（renderFactoryLive：最新開發/改修結果＋建造中渠倒數）。
function renderFactory() { renderFactoryLive(); renderFactoryTabs(); }
// 「動態」分頁 log 的行數上限；重播期間的緩衝也用同一上限，兩者都是「這個 log 最多保留幾行」。
const LOG_LINE_LIMIT = 200;
// 啟動重播期間（ready=false）不逐筆碰 DOM：先在記憶體累積最後 LOG_LINE_LIMIT 筆供重播結束後
// 一次性補上「動態」分頁的 log，避免數千筆歷史事件each觸發一次 log DOM 操作。
const replayLogBuffer: { ts: number; path: string }[] = [];
function appendLogRow(ts: number, path: string) {
    const row = document.createElement('div');
    row.textContent = `${formatTime(ts)}  ${path}`;
    log.prepend(row);
    while (log.children.length > LOG_LINE_LIMIT) log.lastChild?.remove();
}
// 出擊中的戰鬥相關 path（與 utils/state.ts 戰鬥分支同一組判準，含單艦隊的航空戰／
// 空襲節點 `api_req_sortie/(ld_)airbattle` 及單艦隊雷達射擊點 `api_req_sortie/ld_shooting`——
// 只寫 `startsWith('api_req_sortie/battle')` 會漏掉它們）。這一組進「出擊」分頁，含同節點的結算與退避。
const isSortieBattlePath = (path: string) =>
    path.startsWith('api_req_sortie/battle')
    || path === 'api_req_sortie/ld_shooting'
    || path.includes('airbattle')
    || path.startsWith('api_req_combined_battle/')
    || path.startsWith('api_req_battle_midnight/')
    || path.endsWith('/night_to_day');
const isNewBattlePacket = (path: string) =>
    isSortieBattlePath(path) && !path.endsWith('result') && !path.endsWith('/goback_port');
// 道具捕撈的自訂換海域提醒（utils/catch-alert.ts）：結算投影寫完 db.sorties 後檢查一次，
// 達到玩家自設條件的大海域發一則系統通知。只在 live 事件跑；面板沒開時沒有紀錄，也不通知。
// 每個大海域用固定通知 id，多開面板時後發的會覆蓋而不會疊兩則。
async function checkCatchAlert(): Promise<void> {
    const rule = loadCatchAlertRule();
    // 時窗內條數只在這場撈到該道具時增加；沒撈到就不必掃 DB。
    if (!rule?.enabled || !state.battleInfo?.useItemDrops?.includes(rule.itemId)) return;
    try {
        const now = Date.now();
        const fired = loadCatchAlertFired(rule);
        const rows = await db.sorties.where('ts').aboveOrEqual(catchAlertQueryFrom(rule, now, fired)).toArray();
        const hits = catchAlertsToFire(rows, rule, now, fired);
        if (!hits.length) return;
        for (const hit of hits) fired.set(hit.area, now);
        saveCatchAlertFired(rule, fired);
        const item = useItemDisplayName(rule.itemId, getLang(), state.useItemName(rule.itemId));
        await Promise.all(hits.map(hit => browser.notifications.create(`kc-catch-alert-${hit.area}`, {
            type: 'basic',
            iconUrl: browser.runtime.getURL('/icon/128.png'),
            title: 'Fleet Chronometer',
            message: t('sortie.catchAlert', { area: `${hit.area} ${state.mapAreaName(hit.area)}`.trim(), hours: rule.hours, n: hit.caught, item }),
        })));
    } catch (error) {
        console.warn('[Fleet Chronometer] 換海域提醒失敗', error);
    }
}
// 秋刀魚祭結束的推算（utils/catch-season.ts）：重播與 live 都餵，需要套用前的持有數。
const seasonEndDetector = new SeasonEndDetector(latestSeason());
// 偵測器的「最後捕獲」只來自還沒裁剪的 raw events；db.sorties 永久保留結算，取兩者較晚者，
// 否則最後一次捕獲早於保留範圍時，下限會退回季節起點。
async function saveSeasonEnd(end: InferredEnd): Promise<void> {
    const season = latestSeason();
    let after = end.after;
    try {
        const last = await db.sorties.where('ts').between(season.start, end.before, true, true).reverse()
            .filter(row => !!row.useItemDrops?.includes(SAURY_ITEM)).first();
        if (last) after = Math.max(after, last.ts);
    } catch { /* 讀不到就用偵測器自己的下限 */ }
    if (saveInferredEnd(season.id, { after, before: end.before }) && ready) renderFleets();
}
async function consume(id: number, ts: number, path: string, api: any, req?: Record<string, string>): Promise<void> {
    if (id <= maxId) return;
    const sauryBefore = state.useItemCount(SAURY_ITEM);
    if (path === 'api_req_map/start' || path === 'api_req_map/next' || isNewBattlePacket(path)) {
        taihaDetailsHidden = false;
        if (ready && senkaTray.isOpen()) senkaTray.setOpen(false);
    }
    // [debug] 效能量測：live 事件才量（重播期間量測沒意義，且會洗版）。
    // 超過 15ms 才印，用來排查「切換到某介面很慢」是卡在 state 處理還是 renderAll()。
    const t0 = ready ? performance.now() : 0;
    let t1 = 0;
    projectionThroughEventId = await projectEventAndAdvance(
        projector,
        { id, ts, path, api, req },
        projectionThroughEventId,
        eventId => advanceProjectionCursor(db, eventId),
        () => {
            t1 = ready ? performance.now() : 0;
            const timing = inFlightTimings.get(id);
            if (timing) timing.projected = wallNow();
        },
    );
    // meta write 失敗時不會執行到這裡，記憶體去重位置與耐久游標都保留在失敗事件之前。
    maxId = id;
    const seasonEnd = seasonEndDetector.feed(path, ts, api, sauryBefore);
    if (seasonEnd) void saveSeasonEnd(seasonEnd);
    // 重播歷史事件（ready=false）時完全不碰 DOM：renderAll() 是整頁 innerHTML 重建，
    // 事件數量可能達數千筆（events 只在 start2 時裁剪到約兩個登入世代），逐筆重render
    // 會讓面板開啟瞬間卡死主執行緒，使用者切換遊戲畫面時感覺「非常慢」。
    // 情境自動切換／待驗證封包擷取／log 列表同理，只在 live 事件時才需要即時反映。
    if (ready) {
        appendLogRow(ts, path);
        if (path === 'api_req_sortie/battleresult' || path === 'api_req_combined_battle/battleresult') { void checkCatchAlert(); void refreshSauryCatch(); }
        // 斬殺線補撈：**mapinfo 一到就跑**（＝點開出擊海域選單的那一刻，此時量表值剛更新），
        // 不必等到真的出擊。map/start 也跑一次，涵蓋沒經過選單直接再戰的情況；一張圖只掃
        // 一次 DB，重複呼叫是免費的（見 restoreGaugeBossHp）。非同步，補到新值才重畫。
        if (path === 'api_get_member/mapinfo' || path === 'api_req_map/start') {
            void restoreGaugeBossHp().then(changed => { if (changed) renderSortie(); })
                .catch(e => console.warn('[Fleet Chronometer] Boss HP 恢復失敗', e));
        }
        if (senkaPinned && (path === 'api_port/port' || path === 'api_get_member/mapinfo'
            || path === 'api_req_quest/clearitemget' || path === RANKING_API_PATH)) {
            void refreshSenka();
        }
        // 回到母港畫面 → 一般分頁母港「遠征中」分組。從編成等不換情境的畫面回港時，
        // 使用者若已手動選過分頁（例如點艦隊切到泊地）則不動。
        if (path === 'api_port/port') {
            if (autoSwitch('general', 'port') || !manualOverride) renderGeneral.showHarborExped();
        }
        else if (path === 'api_req_map/start') { autoSwitch('sortie', 'sortie'); switchFleetViewToSortie(); }
        else if (isSortieBattlePath(path)) autoSwitch('sortie', 'sortie');
        // 進入演習畫面（api_get_member/practice）或演習戰鬥／結算 → 出擊分頁的演習畫面
        else if (path === 'api_get_member/practice' || path.startsWith('api_req_practice/')) autoSwitch('sortie', 'practice');
        // 進入遠征介面（api_get_member/mission）或發出遠征（mission/start）→ 遠征分頁
        else if (path === 'api_get_member/mission' || path === 'api_req_mission/start') autoSwitch('exped', 'exped');
        // 任務圖示為遊戲全域頭部列常駐圖示，任何畫面下點選都會送這個封包 → 切到一般
        // 分頁的「任務」子頁。只在剛進入任務畫面時切子頁；同畫面內翻頁、接受任務會再送
        // questlist，不把使用者手動選的子頁切回去。
        else if (path === 'api_get_member/questlist') {
            if (autoSwitch('general', 'quest')) renderGeneral.showQuestPage();
        }
        // 進入入渠畫面（api_get_member/ndock）或入渠操作 → 一般分頁母港「入渠」分組的渠位。
        // 只在剛進入入渠情境時定位；同一畫面內入渠後再送的 ndock 不把使用者選的待修清單切回渠位。
        else if (path === 'api_get_member/ndock'
            || path === 'api_req_nyukyo/start'
            || path === 'api_req_nyukyo/speedchange') {
            if (autoSwitch('general', 'dock')) renderGeneral.showDock();
        }
        // 進入工廠（preset_dev_items）/改修工廠（remodel_slotlist）或工廠操作
        // （開發/建造/領艦/改修）→ 工廠分頁（僅顯示當下看板，歷史清單見情報總括）
        else if (path === 'api_get_member/preset_dev_items'
            || path === 'api_req_kousyou/remodel_slotlist'
            || path === 'api_req_kousyou/createitem'
            || path === 'api_req_kousyou/createship'
            || path === 'api_req_kousyou/getship'
            || path === 'api_req_kousyou/remodel_slot') autoSwitch('factory', 'factory');
        // wanted 擷取只在開發用 UI 開啟時進行——正式建置沒有清除／複製介面，
        // 繼續寫入會永久釘住 raw events 卻無法由使用者管理（見 utils/debug-ui.ts）。
        if (isDebugUiEnabled()) {
            const tag = state.wantedTag(path, api, req);
            if (tag) void captureWanted(id, tag, ts, path);
        }
        const t2 = performance.now();
        renderAll();
        const t3 = performance.now();
        finishTiming(id, path);
        if (t3 - t0 > 15) {
            console.log(`[Fleet Chronometer][perf] ${path} state ${(t1 - t0).toFixed(1)}ms, renderAll ${(t3 - t2).toFixed(1)}ms`);
        }
    } else {
        replayLogBuffer.push({ ts, path });
        if (replayLogBuffer.length > LOG_LINE_LIMIT) replayLogBuffer.shift();
    }
}
// 泊地修理／給糧倒數（一般分頁母港「泊地」分組）：只改 .rcd 的文字，不重繪分組。
// 錨點與週期存在 data-* 上，故這裡不需要重算 GameState。
function tickRepairCountdowns() {
    // 泊地修理倒數到 0 後改顯示累積回復量（+N HP），回復量跨過下一個 HP 時也要重繪，都交給 renderGeneral。
    let rerender = false;
    for (const el of document.querySelectorAll<HTMLElement>('.rcd[data-anchor]')) {
        const anchor = Number(el.dataset.anchor);
        const interval = Number(el.dataset.interval);
        if (!Number.isFinite(anchor) || !Number.isFinite(interval)) continue;
        const ms = nextSettlementIn(anchor, interval);
        if (ms === undefined) continue;
        if (ms <= 0) { rerender = true; continue; }
        const text = countdownText(ms);
        if (el.textContent !== text) el.textContent = text;
    }
    for (const el of document.querySelectorAll<HTMLElement>('.rgain[data-refresh-at]')) {
        if (Date.now() >= Number(el.dataset.refreshAt)) rerender = true;
    }
    // 全域給糧計時：倒數跨過一次結算時，次數與各隊的 +N／回港即滿都會變，重繪一般分頁。
    for (const el of document.querySelectorAll<HTMLElement>('.mcd[data-anchor]')) {
        const anchor = Number(el.dataset.anchor);
        if (!Number.isFinite(anchor)) continue;
        const { ticks, nextIn } = moraleTimer(anchor, Date.now(), el.dataset.held === '1');
        if (String(ticks) !== el.dataset.ticks || nextIn === null) { rerender = true; continue; }
        const text = `${t('repair.nextLabel')} ${countdownText(nextIn)}`;
        if (el.textContent !== text) el.textContent = text;
    }
    if (rerender) renderGeneral();
    for (const el of document.querySelectorAll<HTMLElement>('.ccd[data-eta]')) {
        const eta = Number(el.dataset.eta);
        if (!Number.isFinite(eta)) continue;
        const text = condCountdownText(eta, el.dataset.supply === '1');
        if (el.textContent !== text) el.textContent = text;
    }
}
// 基地航空隊疲勞：回復是時間到就發生、**遊戲不會送封包**，故沒有任何事件會觸發重繪。
// 這裡每秒算一次「目前該顯示哪些標記」的簽章，變了才重畫——不是每秒無條件重繪
// （那會白白重建整個分區的 DOM）。標記消失時編成列的按鈕顏色也要跟著退掉。
function lbasCondSignature(): string {
    return state.airBases_().map(ab =>
        ab.squadrons.map(sq => sq.state !== 1 ? '-'
            : `${state.lbasCondStateNow(sq.cond, ab)[0]}${state.lbasCondCertaintyNow(sq.cond, ab)?.[0] ?? ''}`).join('')
    ).join('|');
}
let lastLbasCondSig = '';
function tickLbasCond() {
    const sig = lbasCondSignature();
    if (sig === lastLbasCondSig) return;
    lastLbasCondSig = sig;
    renderFleetNav();
    if (showLbas) renderAirBases();
}
// 一般分頁的倒數只更新既有文字節點，避免每秒重建任務說明的 DOM，讓文字選取與翻譯工具
// 可以持續指向同一份內容。
function tickGeneralCountdowns() {
    if (tab !== 'general') return;
    for (const el of generalEl.querySelectorAll<HTMLElement>('[data-countdown-at]')) {
        const completeAt = Number(el.dataset.countdownAt);
        if (!Number.isFinite(completeAt)) continue;
        const text = fmt(completeAt);
        if (el.textContent !== text) el.textContent = text;
    }
}
let lastQuestDay = questDay(Date.now());
setInterval(() => {
    tickGeneralCountdowns();
    // 每日 05:00 JST 換日且無新封包時，刷新任務進度檢視（questSignature 僅在進度有變時重繪）。
    const nowTs = Date.now();
    const today = questDay(nowTs);
    if (today !== lastQuestDay) {
        lastQuestDay = today;
        if (tab === 'general') renderGeneral(nowTs);
    }
    // 建造渠倒數每秒更新；今日改修只在日本時間 0 點換表時重算。
    if (tab === 'factory') { renderFactoryLive(); renderFactoryTabs(true); }
    tickRepairCountdowns();                       // 泊地修理/給糧倒數＋疲勞倒數
    tickLbasCond();                               // 基地航空隊疲勞回復（無封包可觸發）
    tickSenka();                                  // 戰果截止倒數（跨分鐘才更新）
}, 1000);
// 事件消費採「單一有序佇列」：所有 live 事件 id 進 pending，由 pump() 逐一 await
// db.get 後 consume。這樣「啟動重播」與「即時訊息」不會交錯——否則即時訊息的
// db.get 可能在重播 drain 的 await 空檔先 resolve，搶先推高 maxId，害較早的事件
// 被 consume 的 `id<=maxId` 去重誤丟。pump 未 ready 時直接返回，live id 先積著等重播完。
let pumping = false;
let projectionFailed = false;
// 讀取失敗的重試節奏。IndexedDB 暫時讀不到（交易衝突、儲存空間忙碌）跟「投影失敗」
// 是兩回事：前者重試就會過，後者代表衍生資料已經不一致，不能在同一份 GameState 上繼續。
const READ_RETRY_DELAY_MS = 2000;
let readRetryTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReadRetry() {
    if (readRetryTimer !== null) return;
    readRetryTimer = setTimeout(() => { readRetryTimer = null; void pump(); }, READ_RETRY_DELAY_MS);
}
function stopAfterProjectionFailure(error: unknown) {
    projectionFailed = true;
    // 不在同一份已部分變更的 GameState 上繼續；raw event 仍在 db.events，重開 panel 可重建。
    console.error('[Fleet Chronometer] derived event projection failed; panel pump stopped', error);
    setNotice('fatal', t('panel.stopped', { reason: describeError(error) }), t('panel.stoppedHint'));
}
// 依值移除：await 期間 kc:live 可能把較小 id 排到 pending[0]，shift() 會丟掉那筆未處理的事件。
function removePending(id: number) {
    const index = pending.indexOf(id);
    if (index >= 0) pending.splice(index, 1);
}
async function pump() {
    if (pumping || !ready || projectionFailed) return;
    pumping = true;
    try {
        while (pending.length) {
            const id = pending[0];
            if (id <= maxId) {
                inFlightTimings.delete(id);
                removePending(id);
                continue;
            }
            const timing = inFlightTimings.get(id);
            if (timing) timing.picked = wallNow();
            let r: ApiEventRow | undefined;
            try {
                r = await db.events.get(id);
            } catch (error) {
                // 暫時性讀取失敗：事件留在佇列裡等下一輪，**不可** latch 成永久停止——
                // 那會讓面板從此不再更新，而原因只是一次讀取抖動。
                console.warn('[Fleet Chronometer] 讀取事件失敗，稍後重試', id, error);
                setNotice('backlog', t('panel.queueBacklog', { n: pending.length }));
                scheduleReadRetry();
                return;
            }
            if (!r) {
                inFlightTimings.delete(id);
                removePending(id);
                continue;
            }
            if (timing) timing.loaded = wallNow();
            try {
                await consume(r.id!, r.ts, r.path, r.api, r.req);
            } catch (error) {
                stopAfterProjectionFailure(error);
                return;
            }
            removePending(id);
        }
        // 佇列清空＝讀取已恢復，把積壓提示收掉。
        if (noticeKind === 'backlog') setNotice('none');
    } finally { pumping = false; }
}
browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'kc:live') return;
    // id 必須是合法事件 ID 才入佇列：一筆壞訊息就足以讓 db.events.get() 一直丟錯。
    if (!Number.isSafeInteger(msg.id) || msg.id <= 0) return;
    // 已停止消費後不再累積：事件本身在 db.events 裡不會遺失，重新載入面板就會重建，
    // 繼續往 pending 塞只會讓記憶體無止境成長，而且一筆都不會被處理。
    if (projectionFailed) return;
    if (ready && isDebugUiEnabled()) {
        const timing = parseCaptureTiming(msg.timing);
        if (timing) {
            timing.panelRecv = wallNow();
            inFlightTimings.set(msg.id, timing);
            while (inFlightTimings.size > IN_FLIGHT_TIMING_LIMIT) {
                const oldest = inFlightTimings.keys().next().value;
                if (oldest === undefined) break;
                inFlightTimings.delete(oldest);
            }
        }
    }
    if (!pending.includes(msg.id)) {
        pending.push(msg.id);
        pending.sort((left, right) => left - right);
    }
    void pump();
});
// 面板視窗單例化：使用者點擴充圖示時 background 會 ping，回報自己的 windowId 供聚焦
// （見 background.ts action.onClicked）。return true = 稍後非同步呼叫 sendResponse。
browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== 'kc:panel-ping') return;
    // 取不到視窗時也要回覆，background 才不會一直等。
    return replyWhenSettled(browser.windows.getCurrent().then(w => w.id), sendResponse);
});
// 先畫殼、再讀 DB（同 overview/main.ts renderSection 的慣例）：分頁列與狀態橫幅必須在
// 任何 await 之前就出現。否則 Dexie 版本升級被其他分頁擋住、或重播中途丟例外時，整個
// 面板會是一片空白，連「為什麼」都看不到。
renderTabs();
setNotice('loading', t('panel.loading'));

// 原始 events 會定期裁剪，但 replays（戰鬥封包）與 sorties（Boss 節點事實）另有持久
// 保留規則。面板重開後由兩者恢復 Boss HP，否則 mapBossHp 只存在記憶體，載入正式版
// 擴充後就會失去斬殺線。只查目前出擊海域，避免把整座重播資料庫搬進記憶體。
//
// **時機是「出擊開始」不是「面板啟動」**：sortieInfo 在 api_port/port 會被清空，面板
// 幾乎都是在母港開的，只在啟動時查等於永遠查不到，斬殺線要等這次 session 自己再打一次
// Boss 才會出現——那正是這支要修的問題。故啟動與每次 api_req_map/start 都跑一次。
// 也刻意不用「已知就略過」當快門：目前 gauge 的有效 Boss 可能換成較低 HP 的最終形態；
// 新重播以 bossCellNo 排除破甲路線上的舊 Boss，再交給 observeMapBossHp 向下更新。
// 頻率是每次出擊一次，成本可接受。
//
// **不以 sortieInfo 為前提**：斬殺線的兩個材料在母港就到齊了——量表值來自 mapinfo（點開
// 出擊海域選單即送來），Boss HP 來自本機出擊紀錄。把補撈綁在「正在出擊中」會逼使用者
// 花一次出擊的資源才看得到結果，而那次出擊本身正是要靠這條線去決定要不要打的。
//
// 一張圖／難度／血條只掃一次 DB（bossHpScanned）。**不可改用「mapBossHp 已有值就跳過」當快門**：
// 本次 session live 觀測到的可能是不同形態，掃描結果先以目標 Boss 身分分級，再交給
// observeMapBossHp 依目前血條同一目標 Boss 的 baseHp 觀測值向下更新。
const bossHpScanned = new Set<string>();

async function restoreMapBossHp(mapArea: number, mapNo: number, diff: number, gaugeNum?: number): Promise<boolean> {
    const mapId = mapArea * 10 + mapNo;
    const before = state.mapBossHp.get(mapId);
    const map = `${mapArea}-${mapNo}`;
    // sorties 是每筆 <1KB 的摘要，整表過濾成本可忽略；replays 才是帶原始封包的大列。
    const bossRows = await db.sorties
        .filter(row => row.map === map && !!row.boss && !row.imported && !row.catchOnly)
        .toArray();
    let scanned = 0;
    let bestSpecificity = -1;
    let exactBaseHp: number | null = null;
    let legacyBaseHp: number | null = null;
    if (bossRows.length > 0) {
        // 逐列串流而不是 toArray()：一張活動海域的重播可能有數十場、每場數則原始戰鬥封包，
        // 整批載入會把幾十 MB 搬進面板記憶體。每次只留一列，交給同一支純函式算。
        await db.replays.where('world').equals(mapArea).each(row => {
            if (row.mapnum !== mapNo || row.imported) return;
            scanned++;
            const specificity = bossHpReplaySpecificity(row, diff, gaugeNum);
            if (specificity == null || specificity < bestSpecificity) return;
            const hp = observedBossHp([row], bossRows, mapArea, mapNo, diff, gaugeNum);
            if (hp == null) return;
            // 先完整保留身分較精確的候選；只有沒有精確證據時，才使用舊資料回退。
            // 這個優先序必須跨整個串流維持，不能在每一列單獨判斷後再混合最大／最小值。
            if (specificity > bestSpecificity) {
                bestSpecificity = specificity;
                exactBaseHp = null;
                legacyBaseHp = null;
            }
            const bossCellNo = Number(row.bossCellNo);
            if (Number.isSafeInteger(bossCellNo) && bossCellNo > 0) {
                exactBaseHp = exactBaseHp == null ? hp : Math.min(exactBaseHp, hp);
            } else {
                legacyBaseHp = legacyBaseHp == null ? hp : Math.max(legacyBaseHp, hp);
            }
        });
    }
    // 有目標 Boss 身分的新紀錄時完全忽略舊式無身分推導；沒有時才用舊版最大值相容，
    // 避免舊階段較低 HP Boss 再次污染目前血條。
    const recoveredBaseHp = exactBaseHp ?? legacyBaseHp;
    if (recoveredBaseHp != null) state.observeMapBossHp(mapArea, mapNo, recoveredBaseHp, gaugeNum);
    const after = state.mapBossHp.get(mapId);
    console.log(`[Fleet Chronometer] bossHp ${map}: 重播=${scanned} Boss紀錄=${bossRows.length} `
        + `記憶體=${before ?? '無'}→${after ?? '無'}`);
    return after !== before;
}

// 對所有「尚未攻略的 boss 撃破型量表」補撈斬殺線。mapinfo 一到就跑（點開出擊海域選單
// 那一刻），面板啟動時也跑一次。回傳是否有任一張圖的斬殺線改變，供呼叫端決定要不要重畫。
async function restoreGaugeBossHp(): Promise<boolean> {
    let changed = false;
    for (const { mapId, mapArea, mapNo, gauge } of state.unclearedHpGaugeMaps()) {
        // 同一活動圖切換血條後，當前 mapinfo 只保留一個 gauge；從既有 replay
        // 的 gaugeNum 收集其他已觀測血條，才能像 KC3Kai 一樣切回時恢復各自 baseHp。
        const gaugeNums = new Set<number | undefined>([gauge.gaugeNum]);
        if (gauge.gaugeNum !== undefined) {
            await db.replays.where('world').equals(mapArea).each(row => {
                const n = row.gaugeNum;
                if (row.mapnum === mapNo && !row.imported
                    && (row.diff === gauge.selectedRank || row.diff === 0)
                    && typeof n === 'number' && Number.isSafeInteger(n) && n > 0) gaugeNums.add(n);
            });
        }
        for (const gaugeNum of gaugeNums) {
            const key = `${mapId}:${gauge.selectedRank}:${gaugeNum ?? '?'}`;
            if (bossHpScanned.has(key)) continue;
            bossHpScanned.add(key);
            try {
                if (await restoreMapBossHp(mapArea, mapNo, gauge.selectedRank, gaugeNum)) changed = true;
            } catch (e) {
                bossHpScanned.delete(key);   // 失敗不算掃過，下次 mapinfo 再試
                console.warn('[Fleet Chronometer] Boss HP 恢復失敗', key, e);
            }
        }
    }
    return changed;
}

(async () => {
    try {
        const [snapshots, events, storedProjectionCursor, observed, seen, mapLabels] = await Promise.all([
            db.snapshot.toArray(),
            db.events.orderBy('id').toArray(),
            readProjectionCursor(db),
            db.questObserved.toArray(),
            db.questSeen.toArray(),
            // 補充節點字母讀不到只是少了遊戲內字母，不擋面板啟動。
            db.mapLabels.toArray().catch(() => []),
        ]);
        // 先於重播載入：任務進度在套用事件當下就查節點字母。
        for (const row of mapLabels) setRuntimeEdgeLetters(row.map, row.letters);
        const plan = planStateRecovery(snapshots, events);
        projectionThroughEventId = storedProjectionCursor;
        // 背景累積的士氣回復相位推估當起點，重播時再以保留中的母港觀測補強（見 utils/cond-phase-store.ts）。
        state.condPhase = await readCondPhase(db).catch(() => state.condPhase);
        // baseline 只更新 GameState；不可交給 projector，避免建立 derived rows 或啟動 UI 副作用。
        applySnapshotBaseline(state, plan.baselineSnapshots);
        for (const row of plan.rawEvents) {
            await consume(row.id!, row.ts, row.path, row.api, row.req);
        }
        applyArchivedQuestObservations(
            state,
            observed,
            new Set(plan.rawEvents.flatMap(row => row.id === undefined ? [] : [row.id])),
        );
        applyArchivedQuestSeen(state, seen);
        // 重播完 events 後，mapGauges 已是最新一次 mapinfo 的內容，這裡把各未攻略海域的
        // 斬殺線一次補齊——面板一開（不論在母港或出擊中）就該看得到，不必等下一則封包。
        await restoreGaugeBossHp();
        await refreshSauryCatch();
        if (senkaPinned) await refreshSenka();
        ready = true;
        setNotice('none');
        // 重播期間累積的 log 一次性補上（陣列已依時間順序，逐筆 prepend 使最新的在最上面）
        replayLogBuffer.forEach(({ ts, path }) => appendLogRow(ts, path));
        renderAll();      // 重播完成後才做第一次整頁渲染
        if (isDebugUiEnabled()) void renderWanted();   // 開發用：載入既有 session 的待驗證封包
        void pump();           // 處理啟動期間積在 pending 的 live 事件
    } catch (error) {
        // 啟動重播失敗：pump 同樣不能在這份半成品 state 上繼續（理由見
        // stopAfterProjectionFailure），但訊息要講「啟動失敗」而不是「已停止接收」。
        projectionFailed = true;
        console.error('[Fleet Chronometer] panel startup failed', error);
        setNotice('fatal', t('panel.loadFailed', { reason: describeError(error) }), t('panel.stoppedHint'));
    }
})();
