// 鎮守府情報總括各分區共用的小工具。overview 是獨立分頁、不消費 live 事件，
// 需要「當前狀態」時就地重建一個 GameState（重播 db.snapshot 墊底＋db.events，同面板
// 啟動流程）——讀取用途，不寫任何 DB（擷取/歸檔是面板的職責，見 panel/main.ts）。
import { db } from '@/utils/db';
import { esc, gearIconHtml, matIconHtml, pinIconHtml } from '@/utils/html-escape';
import { eventTermLabel, eventTermSeasonLabel } from '@/utils/event-calendar';
import { eventWorldLabel, type EventMapFilterPlan, type EventWorldFilter } from '@/utils/sortie-detail';
import { GameState } from '@/utils/state';
import { applyStateRecoveryPlan, planStateRecovery } from '@/utils/state-recovery';
import { applyArchivedQuestObservations } from '@/utils/quest-observed';
import { applyArchivedQuestSeen } from '@/utils/quest-seen';
import { setRuntimeEdgeLetters } from '@/utils/map-node-letters';
import { getLang, t } from '@/utils/ui-i18n';
import { itemCatalog } from '@/utils/item-catalog';
import { formatDateTime, formatShortDateTime } from '@/utils/date-format';
import { downloadBlob } from '@/utils/download';

export { esc, gearIconHtml, matIconHtml, pinIconHtml };

// 遠征紀錄與遠征開放共用：useitem id 的名稱與圖示。資材在目錄中也以同一組 id 識別，不能拿 material apiId 對照。
export const itemName = (id: number) => itemCatalog.find(entry => entry.id === id
    && (entry.countSource.kind === 'useitem' || entry.countSource.kind === 'material'))?.names[getLang()] ?? `#${id}`;
export const USE_ITEM_ICONS: Readonly<Record<number, string>> = {
    1: 'resource/drum', 2: 'resource/torch', 3: 'resource/devmat', 4: 'resource/screw',
    10: 'resource/furniture-box-small', 11: 'resource/furniture-box-medium', 12: 'resource/furniture-box-large',
    59: 'ui/provision',
};

/** rank → CSS class 後綴（s/a/b/c/d）；非 S/A/B/C/D 回空，避免匯入字串進 class。 */
export function rankClassSuffix(rank: string): string {
    const r = rank.trim().toUpperCase();
    return r === 'S' || r === 'A' || r === 'B' || r === 'C' || r === 'D' ? r.toLowerCase() : '';
}

// ── 清單樣板（prefs／日期／關鍵字／分頁）────────────────────────────────
// key 字串由各分區傳入，不可改（避免使用者偏好被重置）。篩選／DOM 仍留在分區。

/** localStorage JSON 偏好：解析失敗或 parse 拋錯時回 fallback。 */
export function loadJsonPrefs<T>(key: string, fallback: T, parse: (raw: unknown) => T): T {
    try {
        return parse(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
        return fallback;
    }
}

export function saveJsonPrefs(key: string, prefs: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* 隱私模式等：靜默 */ }
}

/**
 * 偏好裡的欄位清單：依 `all` 的順序保留 `raw` 內出現的欄位。`raw` 不是陣列、或過濾後一個
 * 欄位都沒有時退回 `fallback`——不能沒有可見欄位，否則表格失去內容與可恢復控制項。
 */
export function parseColumnIds<T extends string>(raw: unknown, all: readonly { id: T }[], fallback: T[]): T[] {
    if (!Array.isArray(raw)) return fallback;
    const cols = all.filter(c => raw.includes(c.id)).map(c => c.id);
    return cols.length ? cols : fallback;
}

/** 偏好裡的每頁筆數：必須是 `sizes` 內的值，否則退回 `fallback`。 */
export function parsePageSize<S extends number>(raw: unknown, sizes: readonly S[], fallback: S): S {
    return (sizes as readonly number[]).includes(raw as number) ? raw as S : fallback;
}

/** 千分位數字（依瀏覽器語言）。 */
export const fmtNum = (n: number) => n.toLocaleString();

/** 活動下拉：`all`＋各次活動。跨年時依年份 optgroup，組內只寫季節以免重複年份。 */
export function eventFilterSelectHtml(
    groups: EventMapFilterPlan['eventGroups'],
    selected: EventWorldFilter,
    allLabel: string,
): string {
    const body = groups.map(group => {
        const options = group.options.map(option =>
            `<option value="${option.world}"${option.world === selected ? ' selected' : ''}>${esc(option.label)}（${option.count}）</option>`).join('');
        return group.label ? `<optgroup label="${esc(group.label)}">${options}</optgroup>` : options;
    }).join('');
    return `<option value="all"${selected === 'all' ? ' selected' : ''}>${esc(allLabel)}</option>${body}`;
}

/** 活動主標：年表命中用「2026夏季」；表外才退 master 標題或 `#id`。 */
export function eventDisplayName(world: number, masterName: string | undefined): string {
    return eventTermLabel(world, t) ?? eventWorldLabel(world, masterName, t('area.event'));
}

/** title 才併官方作戰名；下拉與徽章不重複那串長標題。 */
export function eventDisplayTitle(world: number, masterName: string | undefined): string {
    const name = eventDisplayName(world, masterName);
    const official = masterName?.trim();
    return official && official !== name ? `${name}　${official}` : name;
}

export function eventTermForFilter(world: number): { year: number; seasonLabel: string } | null {
    return eventTermSeasonLabel(world, t);
}

/** 關卡／海域下拉。跨活動時用 optgroup，組內仍是 E{n}，避免兩個 E1 看起來像同一關。 */
export function mapFilterSelectHtml(
    groups: EventMapFilterPlan['mapGroups'],
    selected: string,
    allLabel: string,
): string {
    const body = groups.map(group => {
        const options = group.options.map(option =>
            `<option value="${esc(option.map)}"${option.map === selected ? ' selected' : ''}>${esc(option.label)}（${option.count}）</option>`).join('');
        return group.label ? `<optgroup label="${esc(group.label)}">${options}</optgroup>` : options;
    }).join('');
    return `<option value="all"${selected === 'all' ? ' selected' : ''}>${esc(allLabel)}</option>${body}`;
}

export function readEventWorldFilter(value: string): EventWorldFilter {
    if (value === 'all' || value === '') return 'all';
    const world = Number(value);
    return Number.isSafeInteger(world) && world > 0 ? world : 'all';
}

/** `<input type="date">` → 本地日開始時間戳；空字串／無效回 null。 */
export function dateStart(value: string): number | null {
    if (!value) return null;
    const ts = new Date(`${value}T00:00:00`).getTime();
    return Number.isFinite(ts) ? ts : null;
}

/** `<input type="date">` → 本地日結束時間戳；空字串／無效回 null。 */
export function dateEnd(value: string): number | null {
    if (!value) return null;
    const ts = new Date(`${value}T23:59:59.999`).getTime();
    return Number.isFinite(ts) ? ts : null;
}

/** 本機日期 → 'YYYY-MM-DD'（<input type=date> 用；不可用 toISOString，那是 UTC 會差一天）。 */
export function toDateInputValue(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface Page<T> {
    rows: T[];
    /** 1-based；資料變少時會被夾回最後一頁，故呼叫端要用回傳值而非自己記的值。 */
    page: number;
    pageCount: number;
    /** 這一頁在全體中的 1-based 起訖（0 筆時為 0）。 */
    from: number;
    to: number;
    total: number;
}

/** 取某一頁。size===0 為全部；page 超出範圍時夾到有效範圍。對齊 ships 的 paginate 語意。 */
export function paginate<T>(rows: T[], size: number, page: number): Page<T> {
    const total = rows.length;
    if (size === 0) return { rows, page: 1, pageCount: 1, from: total ? 1 : 0, to: total, total };
    const pageCount = Math.max(1, Math.ceil(total / size));
    const current = Math.min(Math.max(1, page), pageCount);
    const start = (current - 1) * size;
    const slice = rows.slice(start, start + size);
    return {
        rows: slice, page: current, pageCount,
        from: slice.length ? start + 1 : 0, to: start + slice.length, total,
    };
}

// 重建當前 GameState：共用規劃器會依 retained raw events 的第一筆 ID 選出安全 baseline。
// overview 僅套用 reducer，不經 EventProjector，因此不寫任何 derived tables。
export async function loadGameState(): Promise<GameState> {
    return (await loadGameStateWithCursor()).state;
}

/**
 * 同 loadGameState，另回傳讀取當下 db.events 的最大 id：即時更新（live-state.ts）從這個游標之後
 * 接著套用新事件。游標取「讀到的全部事件」而不是 plan.rawEvents——baseline 之前的事件已由快照涵蓋。
 */
export async function loadGameStateWithCursor(): Promise<{ state: GameState; lastEventId: number }> {
    const gs = new GameState();
    const [snapshots, events, observed, seen, mapLabels] = await Promise.all([
        db.snapshot.toArray(),
        db.events.orderBy('id').toArray(),
        db.questObserved.toArray(),
        db.questSeen.toArray(),
        // 補充節點字母讀不到只是少了遊戲內字母，不擋載入。
        db.mapLabels.toArray().catch(() => []),
    ]);
    // 先於重播載入：任務進度在套用事件當下就查節點字母。
    for (const row of mapLabels) setRuntimeEdgeLetters(row.map, row.letters);
    const plan = planStateRecovery(snapshots, events);
    applyStateRecoveryPlan(gs, plan);
    applyArchivedQuestObservations(
        gs,
        observed,
        new Set(plan.rawEvents.flatMap(event => event.id === undefined ? [] : [event.id])),
    );
    applyArchivedQuestSeen(gs, seen);
    const lastEventId = events.reduce((max, event) => Math.max(max, event.id ?? 0), 0);
    return { state: gs, lastEventId };
}

// hash 深連結參數：#/<sectionId>?key=value。面板「詳細紀錄」用它指定任務與分頁。
export function hashParams(): URLSearchParams {
    const index = location.hash.indexOf('?');
    return new URLSearchParams(index < 0 ? '' : location.hash.slice(index + 1));
}

/** 參數套用後從網址移除，之後切語言或重繪時不會再把使用者拉回同一處。不觸發 hashchange。 */
export function clearHashParams(): void {
    const index = location.hash.indexOf('?');
    if (index < 0) return;
    history.replaceState(null, '', `${location.pathname}${location.search}${location.hash.slice(0, index)}`);
}

// 檔案下載（Blob + 臨時 <a download>）；實作共用 utils/download.ts。
export { downloadBlob };

export function downloadText(filename: string, text: string, mime = 'text/plain') {
    downloadBlob(filename, new Blob([text], { type: mime }));
}

// 剪貼簿複製＋按鈕暫態回饋（複製成功把按鈕文字換成 doneLabel 1.5 秒）。
// 連點時按鈕上還是暫態文字：原標籤只在第一次記下，計時器重設，避免把「已複製」存成原標籤。
const copyFeedbackTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
export async function copyWithFeedback(btn: HTMLButtonElement, text: string, doneLabel: string) {
    try {
        await navigator.clipboard.writeText(text);
        flashLabel(btn, doneLabel);
    } catch { /* 剪貼簿不可用時靜默 */ }
}

/** 按鈕文字暫時換成結果訊息，1.5 秒後還原。 */
export function flashLabel(btn: HTMLButtonElement, label: string) {
    const orig = btn.dataset.origLabel ??= btn.textContent ?? '';
    btn.textContent = label;
    clearTimeout(copyFeedbackTimers.get(btn));
    copyFeedbackTimers.set(btn, setTimeout(() => { btn.textContent = orig; delete btn.dataset.origLabel; }, 1500));
}

/** 介面日期一律年/月/日（見 utils/date-format.ts）。 */
export const fmtTs = (ts: number) => formatDateTime(ts);
export const fmtShortTs = (ts: number) => formatShortDateTime(ts);

// 四艦隊＋基地航空隊的 Markdown 片段（fleet-overview 匯出用）；外層標題層級由 h 參數控制。
export const AIR_ACTION_KEYS = ['lbas.standby', 'lbas.sortie', 'lbas.airDefense', 'lbas.retreat', 'lbas.rest'];
// lbas：**以海域（maparea id）為單位**的開關表，鍵是 `String(areaId)`，缺席＝顯示。
// 使用者指定「每個海域一個 checkbox 就好」——一個海域最多三個基地、平常整組一起看，
// 逐基地開關只是讓那排 chip 長得更長。⚠️ lbas 必須以海域 id 為鍵：rid 是「該海域的
// 第幾個基地」，中部海域與活動海域各有自己的第一基地航空隊，用 rid 當鍵會兩個海域連動
// （見 utils/state.ts airBaseKey 的災情註解）。
export interface FleetMarkdownScope { fleets: boolean[]; lbas: Record<string, boolean> }

/**
 * 基地航空隊的「所屬海域」標籤。
 *
 * 封包只給**海域（maparea）層級**的 `api_area_id`，**沒有「是 6-4 還是 6-5 的基地」
 * 這種單張地圖資訊**——同一個海域的基地本來就三張圖共用，這不是漏讀欄位。故通常海域
 * 標成「6 中部海域」：那個 6 就是玩家熟悉的「6-x」的 6，讓兩個海域的第一基地航空隊
 * 一眼分得出來。
 *
 * 活動海域的 maparea id（62 之類）對玩家沒有意義故不標；但**名稱回退成通用字串**
 * （master 查無此 id，例如活動已結束、基地資料還留著）時反而要補上 id，否則兩個舊活動
 * 的基地會同樣顯示「活動海域」而分不出誰是誰。
 */
export function airBaseAreaLabel(state: GameState, areaId: number): string {
    const name = state.mapAreaName(areaId);
    if (areaId <= 10) return `${areaId} ${name}`;
    return state.masterMapAreas.has(areaId) ? name : `${name} #${areaId}`;
}

// 表格儲存格內的 `|` 會被當成欄分隔，名稱中若出現須跳脫。
const mdCell = (s: string) => s.replace(/\|/g, '\\|');

/**
 * Markdown 的裝備寫法：`零式艦戦53型(岩本隊) ★MAX`。
 *
 * 改修滿階（★10）寫 `★MAX`，1-9 寫數字，未改修不寫。熟練度不輸出：表格儲存格內
 * 的 `|` 會被當成欄分隔，且使用者指定的格式只列改修值。
 */
export const gearMarkdown = (g: { name: string; level: number }) =>
    mdCell(g.name) + (g.level >= 10 ? ' ★MAX' : g.level > 0 ? ` ★${g.level}` : '');

/**
 * 一艘艦的裝備列（一般槽＋補強增設），一件一行，以 `<br>` 串接供表格儲存格使用。
 * 補強增設有裝才追加，並加 `[補強] ` 前綴；空孔／無孔都不寫。
 */
export function shipGearsMarkdown(s: {
    gears: ({ name: string; level: number } | null)[];
    exGear: { name: string; level: number } | null;
}): string[] {
    const parts = s.gears.filter(Boolean).map(g => gearMarkdown(g!));
    if (s.exGear) parts.push(`[${t('ov.shipsEx')}] ${gearMarkdown(s.exGear)}`);
    return parts;
}

// 兩欄表格：每格一艘艦（或一個基地），奇數時最後一格留空。第一列兼作表頭。
function mdTwoColumnTable(cells: string[]): string[] {
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += 2) {
        rows.push(`| ${cells[i]} | ${cells[i + 1] ?? ''} |`);
        if (i === 0) rows.push('| --- | --- |');
    }
    return rows;
}

/**
 * 掉落艦顯示名。有 master id 時走當前語言譯名；沒有 id 的舊列才用擷取當下存的字串。
 * 名稱是顯示層的事，不能把封包日文名當成已翻譯結果。
 */
export function dropDisplayName(
    row: { drop: string | null; dropMst?: number },
    shipName: (mst: number) => string,
): string | null {
    if (row.dropMst) {
        const named = shipName(row.dropMst);
        if (named && named !== '?') return named;
    }
    return row.drop || null;
}

/** 掉落艦顯示名（艦名解析走 `state`）。 */
export function dropName(row: { drop: string | null; dropMst?: number }, state: GameState): string | null {
    return dropDisplayName(row, mst => state.shipName(mst));
}

/** 活動主標（master 海域名走 `state`）。 */
export function eventNameOf(world: number, state: GameState): string {
    return eventDisplayName(world, state.masterMapAreas.get(world));
}

export function fleetMarkdown(state: GameState, h = '##', scope?: FleetMarkdownScope): string {
    const lines: string[] = [];
    state.fleets().forEach((f, i) => {
        if (!f.ships.length) return;
        if (scope && scope.fleets[i] === false) return;
        lines.push(`${h} ${t('ov.fleetN', { n: i + 1 })} — ${f.name}${f.mission ? `（${t('ov.onMission')}）` : ''}`, '');
        const cells = f.ships.map((s, j) =>
            [`**#${j + 1} ${mdCell(s.name)}** Lv${s.lv}`, ...shipGearsMarkdown(s)].join('<br>'));
        lines.push(...mdTwoColumnTable(cells), '');
    });
    const bases = state.airBases_().filter(b => !scope || scope.lbas[String(b.areaId)] !== false);
    if (bases.length) {
        lines.push(`${h} ${t('ov.airCorps')}`, '');
        const cells = bases.map(b => [
            `**${mdCell(b.name)}**（${mdCell(airBaseAreaLabel(state, b.areaId))}）`,
            `${t(AIR_ACTION_KEYS[b.actionKind] ?? 'lbas.standby')}　${t('ov.airRadius', { n: b.distance })}　${t('ov.airPower', { min: b.airPower.min, max: b.airPower.max })}`,
            ...b.squadrons.map(gearMarkdown),
        ].join('<br>'));
        lines.push(...mdTwoColumnTable(cells), '');
    }
    return lines.join('\n').trimEnd() + '\n';
}
