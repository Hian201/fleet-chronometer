// 資源紀錄：八項資材餘額的時間序列（趨勢圖）＋詳細清單＋活動海域的區段消耗。
//
// ── 版面與資料契約 ───────────────────────────────────────────────────
// 1. **趨勢圖是最上方的一張大圖，八條線疊在一起，用圖例逐條開關**（使用者指定；
//    量級差距（燃料十萬級、螺絲千級）由**開關**解決：y 軸值域只看「顯示中」的序列，關掉大宗資源後剩下的線
//    會自動撐滿整張圖。**雙 y 軸仍然不做**——兩套刻度沒有共同基準，交叉是視覺巧合。
//    序列配色的色相跟遊戲資材圖示（資材 i 恆定拿第 i 個色位，開關不重新分配）；
//    色值是全專案資材色 --mat-*，分離度只保證四大與離散兩組各自組內（design-guidelines §1.2）。
// 2. **餘額是封包事實，消長是差分**。所有「花了多少」都成對顯示起訖時刻；算不出來
//    （期間內沒有取樣）就寫「不可考」，不以 0 頂替（同全專案的缺席處理原則）。
// 3. **控制項只建一次、只重繪 `.rl-body`**（design-guidelines §4.2 的第二種例外）：
//    這裡有使用者自己造出來的狀態——圖表的十字準線、詳細清單的捲動位置與分頁。
//    整塊重繪會把它們全部洗掉。
// 4. **基本資源分帳與離散資材分帳各是原生 `<details class="rl-ledger">`，只建一次**；重繪只換
//    `.rl-basic-body`／`.rl-ledger-body`，外層收合狀態不會被洗掉。離散資材分帳內的道具兌換明細
//    （`.rl-ledger-sub`）於重繪前同步保留開合狀態（§4.2）。來源表（工廠、遠征、任務領獎、
//    道具使用、入渠／改造、出擊帳單）獨立 try 讀取，失敗只影響這一塊，不拖垮上方圖表與清單。
//    溢出提醒（`.rl-overflow`）由兩份分帳共同算出，只在這裡呈現一次。
import type { OverviewSection } from './types';
import { db, type ResourceMarkRow, type ResourceRow } from '@/utils/db';
import { getLang, t } from '@/utils/ui-i18n';
import { DAY_MS } from '@/utils/date-format';
import {
    SEASON_GROUP, eventOperationsOf, eventTermLabel, eventTermOf, operationIndexOfMap, operationMapRange,
    type EventSeason, type SeasonGroup,
} from '@/utils/event-calendar';
import { useItemDisplayName } from '@/utils/item-catalog';
import {
    copyWithFeedback, downloadText, esc, fmtNum, fmtShortTs, fmtTs, loadJsonPrefs, matIconHtml,
    paginate, parsePageSize, saveJsonPrefs,
} from '../lib';
import { bindCsvMenu, csvMenuHtml } from '../csv-menu';
import { multiChartGeometry, nearestIndex, type ChartBox, type MultiChartGeometry } from '@/utils/line-chart';
import {
    buildBasicLedger, remodelBasicCostResolver, type BasicLedger, type BasicLedgerInputs,
} from '@/utils/basic-ledger';
import {
    LEDGER_MATS, buildMaterialLedger, catalogQuestBasicReward, catalogQuestReward, countRecordsAfter,
    remodelCostResolver, type LedgerInputs, type MaterialLedger,
} from '@/utils/material-ledger';
import { hardCapOf } from '@/utils/resource-cap';
import {
    MAT_FILES, MAT_KEYS, bucketSamples, buildEventPeriods, buildEventSummary, delta, downsample,
    normalizeSamples, toCsv, type EventPeriod, type EventSummary, type Granularity, type MatIndex,
    type Milestone, type Sample,
} from '@/utils/resource-log';

const ALL_COLS: MatIndex[] = [0, 1, 2, 3, 4, 5, 6, 7];
// 折線圖預設只看四大資源：量級相近，開頁即可比較消長；其餘資材仍可由圖例隨時加入。
const MAIN_COLS: MatIndex[] = [0, 1, 2, 3];
const PAGE_SIZES = [25, 50, 100, 200, 0] as const;
type PageSize = typeof PAGE_SIZES[number];

const RANGES = [
    { key: '7', days: 7, labelKey: 'ov.rlRange7' },
    { key: '30', days: 30, labelKey: 'ov.rlRange30' },
    { key: '90', days: 90, labelKey: 'ov.rlRange90' },
    { key: 'all', days: 0, labelKey: 'ov.rlRangeAll' },
] as const;

// 折線圖抽稀上限：一張圖 1000 單位寬，超過這個點數再多畫也只是同一個像素疊筆。
const MAX_POINTS = 500;
// padLeft 留給 y 軸刻度標籤（六位數＋千分位）
const BOX: ChartBox = { width: 1000, height: 300, padTop: 12, padBottom: 12, padLeft: 66, padRight: 14 };

// ── 顯示偏好（localStorage；純 UI 偏好，不進 Dexie、不進備份）─────────────
const PREFS_KEY = 'kc-resource-view';

interface Prefs {
    range: string;
    gran: Granularity;
    /** 折線圖顯示中的資材（圖例開關）。 */
    series: MatIndex[];
    cols: MatIndex[];
    showDelta: boolean;
    marks: boolean;
    size: PageSize;
    /** 活動資源消耗：右側看單次明細或歷次比較。 */
    evView: EvView;
    evCmp: EvCmp;
    /** true＝顯示日均，false＝合計。 */
    evAvg: boolean;
}

export type EvView = 'detail' | 'compare';
export type EvCmp = 'attack' | 'after' | 'both';

const defaultPrefs = (): Prefs => ({
    range: '30', gran: 'raw', series: [...MAIN_COLS], cols: [...ALL_COLS],
    showDelta: true, marks: true, size: 50,
    evView: 'detail', evCmp: 'attack', evAvg: false,
});

// 全部關掉會變成一張空白圖；壞值（過濾後為空）與空陣列一律退回預設。
const nonEmptyOr = <T>(list: T[], fallback: T[]): T[] => list.length ? list : fallback;

function loadPrefs(): Prefs {
    const d = defaultPrefs();
    return loadJsonPrefs(PREFS_KEY, d, raw => {
        if (!raw || typeof raw !== 'object') return d;
        const r = raw as Record<string, unknown>;
        return {
            range: RANGES.some(range => range.key === r.range) ? r.range as string : d.range,
            gran: r.gran === 'hour' || r.gran === 'day' || r.gran === 'raw' ? r.gran : d.gran,
            series: nonEmptyOr(Array.isArray(r.series) ? ALL_COLS.filter(i => (r.series as unknown[]).includes(i)) : [], d.series),
            cols: nonEmptyOr(Array.isArray(r.cols) ? ALL_COLS.filter(i => (r.cols as unknown[]).includes(i)) : [], d.cols),
            showDelta: r.showDelta !== false,
            marks: r.marks !== false,
            size: parsePageSize(r.size, PAGE_SIZES, d.size),
            evView: r.evView === 'compare' ? 'compare' : 'detail',
            evCmp: r.evCmp === 'after' || r.evCmp === 'both' ? r.evCmp : 'attack',
            evAvg: r.evAvg === true,
        };
    });
}

const savePrefs = (p: Prefs) => { saveJsonPrefs(PREFS_KEY, p); };

// ── 小工具 ───────────────────────────────────────────────────────────────

/** 消長：正負號一律顯示（沒有符號就分不出「增加 3000」與「剩 3000」）。 */
const fmtDelta = (n: number) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? fmtNum(n) : '0');
const deltaClass = (n: number) => (n > 0 ? 'rl-gain' : n < 0 ? 'rl-drain' : 'rl-flat');

const matChip = (i: MatIndex, value: string, cls = '') =>
    `<span class="rl-chip ${cls}" title="${esc(t(MAT_KEYS[i] + '.full'))}">`
    + `${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}<b>${esc(value)}</b></span>`;

/** 里程碑的顯示名。`mapNo` 就是 E 幾——不顯示 area 編號（玩家不需要知道 62 是什麼）。 */
export function milestoneLabel(m: Milestone): string {
    if (m.kind === 'open') return t('ov.rlEventOpen', { n: m.mapNo });
    return m.seq && m.seq > 0
        ? t('ov.rlEventClearSeq', { n: m.mapNo, seq: m.seq + 1 })
        : t('ov.rlEventClear', { n: m.mapNo });
}

const noSample = () =>
    `<span class="dim" title="${esc(t('ov.rlNoSampleTip'))}">${esc(t('ov.rlNoSample'))}</span>`;

const deltaChips = (values: number[] | null) => (values
    ? ALL_COLS.map(i => matChip(i, fmtDelta(values[i]), deltaClass(values[i]))).join('')
    : noSample());

// ── 純 HTML 建構器 ────────────────────────────────────────────────────────
// 抽到 module scope（不吃閉包）是為了讓 tools/preview/resource-log.ts 能用真實資料
// 產出離線版面預覽——同 sortie-log 分區的作法。真實資料才看得出版面問題（八格圖表、
// 一次活動七個里程碑、六位數字的欄寬…），手捏的假資料看不出來。

/** 詳細清單的一列（含掛在它前面的里程碑）。 */
export interface DetailRow {
    ts: number;
    m: number[];
    /** 與前一列（較舊）的差分；第一列沒有前一列 → null。 */
    d: number[] | null;
    milestones: Milestone[];
}

export interface RenderOpts {
    cols: MatIndex[];
    showDelta: boolean;
    /** 活動 area → 顯示名（GameState.mapAreaName）。 */
    areaName(area: number): string;
}

/**
 * 折線圖區＝**一張大圖＋圖例開關**（使用者指定的形狀）。
 *
 * 圖例不是說明，是控制項：一顆一項資材，點了就開關那條線。y 軸值域只看顯示中的序列
 * （見 utils/line-chart.ts），故關掉燃料之後螺絲會撐滿整張圖——這就是量級差距的解法，
 * 不是拆圖也不是雙 y 軸。
 *
 * 顏色由 `.rl-s{i}` class 決定，**資材 i 恆定拿第 i 個色位**：開關序列時絕不重新分配
 * 顏色，否則關掉一條線會讓其他線全部換色（色彩跟著實體，不跟著排名）。
 */
export function chartHtml(
    samples: Sample[], geo: MultiChartGeometry, visible: MatIndex[], current: Sample | null,
): string {
    const on = new Set(visible);
    const first = samples[0], last = samples[samples.length - 1];
    const byKey = new Map(geo.series.map(sg => [sg.key, sg]));

    // 圖例：色塊＋圖示＋名稱＋目前值。關掉的仍留在列上（淡化），否則使用者不知道還有那一項
    const legend = ALL_COLS.map(i => `<button type="button" class="rl-leg${on.has(i) ? ' on' : ''}"
        data-series="${i}" aria-pressed="${on.has(i)}" title="${esc(t(MAT_KEYS[i] + '.full'))}">
        <span class="rl-swatch rl-s${i}"></span>
        ${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}
        <span class="rl-leg-name">${esc(t(MAT_KEYS[i] + '.full'))}</span>
        <b class="rl-leg-now">${esc(fmtNum(current?.m[i] ?? 0))}</b>
    </button>`).join('');

    const xTicks = first && last && first.ts !== last.ts
        ? `<div class="rl-xaxis dim">
            <span>${esc(fmtShortTs(first.ts))}</span>
            <span>${esc(fmtShortTs((first.ts + last.ts) / 2))}</span>
            <span>${esc(fmtShortTs(last.ts))}</span>
        </div>` : '';

    return `<div class="rl-legend">
        ${legend}
        <span class="grow"></span>
        <button type="button" class="rs-mini rl-series-all">${esc(t('ov.rlSeriesAll'))}</button>
        <button type="button" class="rs-mini rl-series-main">${esc(t('ov.rlSeriesMain'))}</button>
    </div>
    <div class="rl-chart">
        <svg class="rl-svg" viewBox="0 0 ${BOX.width} ${BOX.height}"
             role="img" aria-label="${esc(t('ov.rlChartLabel'))}">
            ${geo.ticks.map(tick => `<line class="rl-grid" x1="${BOX.padLeft}" x2="${BOX.width - BOX.padRight}" y1="${tick.y}" y2="${tick.y}"/>`
                + `<text class="rl-ytick" x="${BOX.padLeft - 8}" y="${tick.y + 4}">${esc(fmtNum(Math.round(tick.value)))}</text>`).join('')}
            <line class="rl-cross" x1="0" x2="0" y1="${geo.top}" y2="${geo.bottom}" hidden/>
            ${visible.map(i => {
        const sg = byKey.get(i);
        if (!sg) return '';
        return sg.line
            ? `<path class="rl-line rl-s${i}" d="${sg.line}"/>`
            : sg.points[0] ? `<circle class="rl-dot rl-s${i}" cx="${sg.points[0].x}" cy="${sg.points[0].y}" r="3"/>` : '';
    }).join('')}
            ${visible.map(i => `<circle class="rl-cursor rl-s${i}" data-cursor="${i}" r="4" hidden/>`).join('')}
        </svg>
        ${xTicks}
    </div>
    <p class="ov-note rl-chart-note">${esc(t('ov.rlChartNote'))}</p>
    <div class="rl-tip" hidden></div>`;
}

/** 顯示中序列的幾何（y 值域只看這幾條——關掉大宗資源，剩下的線才撐得滿）。 */
export function chartGeo(samples: Sample[], visible: MatIndex[], from: number, to: number): MultiChartGeometry {
    const tMin = samples[0]?.ts ?? from;
    const tMax = samples[samples.length - 1]?.ts ?? to;
    return multiChartGeometry(
        samples.map(s => s.ts),
        visible.map(i => ({ key: i, values: samples.map(s => s.m[i] ?? 0) })),
        tMin, tMax, BOX,
    );
}

// ── 活動資源消耗：左側清單（篩選＋依年份分組）＋右側明細／比較 ─────────────────
// 活動的身分（年份季節、各段作戰名）只在清單完整呈現一次；數字只出現在明細與比較表。
// 篩選只切換 `hidden`、不重繪控制項（AGENTS.md 硬約束 9：帶關鍵字輸入的分區不得全量重繪）。

export interface EventEntryOp {
    /** 日文原名（遊戲畫面上的寫法）。 */
    jp: string;
    /** 非日文介面附帶的譯名；與原名相同或日文介面時為 null。 */
    local: string | null;
    /** 多段活動的段標（前段／後段）；單段為 null。 */
    tag: string | null;
}

export interface EventEntry {
    area: number;
    year: number | null;
    season: EventSeason | null;
    /** 「2026夏季」；年表外退回 master 名或 `活動海域 #id`。 */
    termLabel: string;
    ops: EventEntryOp[];
    summary: EventSummary;
}

/**
 * 把各次活動的里程碑、資源序列與出擊時刻組成清單項目。
 * @param masterName 當期 master 的作戰名（只有進行中的活動才有）；年表外的活動靠它命名。
 * @param fallbackName 連 master 都沒有時的顯示名（`活動海域 #id`）。
 */
export function buildEventEntries(
    periods: EventPeriod[],
    samples: Sample[],
    markRows: ResourceMarkRow[],
    sortieRows: { ts: number; map: string }[],
    masterName: (area: number) => string | undefined,
    fallbackName: (area: number) => string,
): EventEntry[] {
    const armed = new Set(markRows.filter(m => m.kind === 'gauge-seen').map(m => m.mapKey));
    const sortiesByArea = new Map<number, number[]>();
    for (const row of sortieRows) {
        const area = Number(row.map.split('-')[0]);
        const list = sortiesByArea.get(area);
        if (list) list.push(row.ts); else sortiesByArea.set(area, [row.ts]);
    }
    for (const list of sortiesByArea.values()) list.sort((a, b) => a - b);
    const lang = getLang();
    return periods.map(p => {
        const term = eventTermOf(p.area);
        const ops = eventOperationsOf(p.area);
        return {
            area: p.area,
            year: term?.year ?? null,
            season: term?.season ?? null,
            termLabel: eventTermLabel(p.area, t) ?? fallbackName(p.area),
            ops: ops
                ? ops.map((o, i) => {
                    const local = lang === 'zh-TW' ? o.zhTW : lang === 'en' ? o.en : null;
                    return { jp: o.jp, local: local && local !== o.jp ? local : null, tag: ops.length > 1 ? eventPartLabel(ops.length, i) : null };
                })
                // 表外的活動只有當期 master 名（活動結束後就沒了）
                : [{ jp: masterName(p.area) ?? fallbackName(p.area), local: null, tag: null }],
            summary: buildEventSummary(p, samples, sortiesByArea.get(p.area) ?? [], armed,
                mapNo => Math.max(0, operationIndexOfMap(p.area, mapNo))),
        };
    });
}

/** 第 index 段的段名；單段活動一律叫「攻略」。 */
export function eventPartLabel(opCount: number, index: number): string {
    if (opCount <= 1) return t('ov.rlEvAttack');
    if (index === 0) return t('ov.rlEvPart0');
    if (index === 1) return t('ov.rlEvPart1');
    return t('ov.rlEvPartN', { n: index + 1 });
}

/** 期間只寫月／日：年份已由清單的年份分組交代；日期與活動年不同（跨年）才補年份。 */
function evDate(ts: number, year: number | null): string {
    const d = new Date(ts);
    return `${year !== null && d.getFullYear() !== year ? `${d.getFullYear()}/` : ''}${d.getMonth() + 1}/${d.getDate()}`;
}

function evDateTime(ts: number, year: number | null): string {
    const d = new Date(ts);
    return `${evDate(ts, year)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const evDays = (days: number) => t('ov.rlEvDaysN', { n: days.toFixed(1) });

/** 一格消長：合計與日均各一個 span，切換只改外層 data-ev-mode，不重繪。 */
function evValue(d: number[] | null, i: MatIndex, days: number | null): string {
    if (!d) return noSample();
    const avg = days === null ? null : Math.round(d[i] / Math.max(days, 1 / 24));
    return `<span class="rl-v rl-ev-tot ${deltaClass(d[i])}">${esc(fmtDelta(d[i]))}</span>`
        + (avg === null ? '' : `<span class="rl-v rl-ev-avg ${deltaClass(avg)}">${esc(fmtDelta(avg))}</span>`);
}

const evCells = (d: number[] | null, days: number | null, extra = '') =>
    ALL_COLS.map(i => `<td class="rl-td-mat${extra}">${evValue(d, i, days)}</td>`).join('');

const evMatHead = () => ALL_COLS.map(i => `<th class="rl-th-mat" title="${esc(t(MAT_KEYS[i] + '.full'))}">`
    + `${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}</th>`).join('');

const SEASON_ORDER: SeasonGroup[] = ['winter', 'spring', 'summer', 'autumn', 'mini'];

/** 分區骨架（控制項只建一次）。清單、明細、比較表在資料讀完後各自填入。 */
export function eventsShellHtml(prefs: { evView: EvView; evCmp: EvCmp; evAvg: boolean }): string {
    const seg = (key: string, items: [string, string][], on: string) =>
        `<div class="rs-seg rl-ev-seg">${items.map(([value, label]) =>
            `<button type="button" data-ev-${key}="${value}"${value === on ? ' class="on"' : ''}>${esc(label)}</button>`).join('')}</div>`;
    return `<section class="rl-ev" data-ev-view="${prefs.evView}" data-ev-cmp="${prefs.evCmp}" data-ev-mode="${prefs.evAvg ? 'avg' : 'total'}">
        <h3>${esc(t('ov.rlEventTitle'))}</h3>
        <p class="ov-note">${esc(t('ov.rlEventNote'))}</p>
        <div class="rl-ev-grid">
            <nav class="rl-ev-side" aria-label="${esc(t('ov.rlEvList'))}">
                <div class="rl-ev-filter">
                    <input class="rs-search rl-ev-q" type="search" autocomplete="off" placeholder="${esc(t('ov.rlEvSearch'))}">
                    <div class="rl-ev-selects">
                        <select class="rl-ev-fyear"><option value="">${esc(t('ov.rlEvAllYears'))}</option></select>
                        <select class="rl-ev-fseason"><option value="">${esc(t('ov.rlEvAllSeasons'))}</option></select>
                        <span class="dim rl-ev-count"></span>
                    </div>
                </div>
                <div class="rl-ev-list"><div class="ov-empty">${esc(t('ov.loading'))}</div></div>
            </nav>
            <div class="rl-ev-main">
                <div class="rl-ev-bar">
                    ${seg('view', [['detail', t('ov.rlEvViewDetail')], ['compare', t('ov.rlEvViewCompare')]], prefs.evView)}
                    <span class="rl-ev-cmpsel">${seg('cmp', [['attack', t('ov.rlEvAttackSum')], ['after', t('ov.rlEvAfter')], ['both', t('ov.rlEvBoth')]], prefs.evCmp)}</span>
                    <span class="grow"></span>
                    ${seg('mode', [['total', t('ov.rlEvTotal')], ['avg', t('ov.rlEvPerDay')]], prefs.evAvg ? 'avg' : 'total')}
                    <button type="button" class="rs-mini rl-only">${esc(t('ov.rlOnlyThis'))}</button>
                </div>
                <div class="rl-ev-detail"></div>
                <div class="rl-ev-cmp"></div>
            </div>
        </div>
    </section>`;
}

/** 篩選下拉的選項（只列實際有紀錄的年份與季節大類）。 */
export function eventFilterOptions(entries: EventEntry[]): { years: string; seasons: string } {
    const years = [...new Set(entries.flatMap(e => (e.year === null ? [] : [e.year])))].sort((a, b) => b - a);
    const groups = new Set(entries.flatMap(e => (e.season === null ? [] : [SEASON_GROUP[e.season]])));
    return {
        years: `<option value="">${esc(t('ov.rlEvAllYears'))}</option>`
            + years.map(y => `<option value="${y}">${y}</option>`).join(''),
        seasons: `<option value="">${esc(t('ov.rlEvAllSeasons'))}</option>`
            + SEASON_ORDER.filter(g => groups.has(g)).map(g => `<option value="${g}">${esc(t(`event.season.${g}`))}</option>`).join(''),
    };
}

function eventItemHtml(e: EventEntry, selected: number | null): string {
    const search = [e.termLabel, ...e.ops.flatMap(o => [o.jp, o.local ?? ''])].join(' ').toLowerCase();
    // 卡片內只寫季節：年份已由分組標題交代（design-guidelines「上層已交代的維度，下層省略」）
    const heading = e.season === null ? e.termLabel : t(`event.season.${e.season}`);
    const on = e.area === selected;
    return `<button type="button" class="rl-ev-item${on ? ' on' : ''}" data-area="${e.area}"
        data-year="${e.year ?? ''}" data-season="${e.season === null ? '' : SEASON_GROUP[e.season]}"
        data-search="${esc(search)}" aria-pressed="${on}">
        <b class="rl-ev-term">${esc(heading)}</b>
        ${e.ops.map(o => `<span class="rl-ev-op">
            ${o.tag ? `<span class="rl-ev-tag">${esc(o.tag)}</span>` : ''}
            <span class="rl-ev-names"><span class="rl-ev-jp" lang="ja">${esc(o.jp)}</span>${o.local ? `<span class="rl-ev-tr">${esc(o.local)}</span>` : ''}</span>
        </span>`).join('')}
    </button>`;
}

/** 依年份分組的清單。預設展開最近兩年；年份不明的活動排最後。 */
export function eventListHtml(entries: EventEntry[], selected: number | null): string {
    if (!entries.length) return `<div class="ov-empty">${esc(t('ov.rlEventNone'))}</div>`;
    const keys = [...new Set(entries.map(e => e.year))].sort((a, b) => (b ?? -1) - (a ?? -1));
    return keys.map((year, i) => {
        const items = entries.filter(e => e.year === year);
        return `<details class="rl-ev-year" data-year="${year ?? ''}"${i < 2 || items.some(e => e.area === selected) ? ' open' : ''}>
            <summary><b>${esc(year === null ? t('ov.rlEvUnknownYear') : String(year))}</b><span class="dim rl-ev-ycount">${items.length}</span></summary>
            <div class="rl-ev-items">${items.map(e => eventItemHtml(e, selected)).join('')}</div>
        </details>`;
    }).join('') + `<div class="ov-empty rl-ev-empty" hidden>${esc(t('ov.rlEvEmpty'))}</div>`;
}

/** 明細：摘要表（各段／攻略合計／攻略後）＋各關區段表。兩張表共用同一組資源欄。 */
export function eventDetailHtml(e: EventEntry): string {
    const s = e.summary;
    const opCount = e.ops.length;
    const partRange = (index: number) => {
        if (opCount <= 1) return '';
        const range = operationMapRange(e.area, index);
        if (!range) return '';
        const seen = s.segments.filter(seg => seg.part === index).map(seg => seg.to.mapNo);
        const to = range.to ?? (seen.length ? Math.max(...seen) : range.from);
        return range.from === to ? `E${range.from}` : `E${range.from}–E${to}`;
    };
    const period = (from: number, to: number) => `${esc(evDate(from, e.year))} ～ ${esc(evDate(to, e.year))}`;
    const rows: string[] = s.parts.map(p => `<tr>
        <th class="rl-ev-k" scope="row">${esc(eventPartLabel(opCount, p.index))}${partRange(p.index) ? ` <small>${esc(partRange(p.index))}</small>` : ''}</th>
        <td class="rl-ev-per">${period(p.from, p.to)}</td>
        <td class="rl-ev-num">${esc(evDays(p.days))}</td>${evCells(p.delta, p.days)}</tr>`);
    if (s.parts.length > 1 && s.attack) {
        rows.push(`<tr class="rl-ev-sumrow">
            <th class="rl-ev-k" scope="row">${esc(t('ov.rlEvAttackSum'))}</th>
            <td class="rl-ev-per">${period(s.attack.from, s.attack.to)}</td>
            <td class="rl-ev-num">${esc(evDays(s.attack.days))}</td>${evCells(s.attack.delta, s.attack.days)}</tr>`);
    }
    if (s.after) {
        rows.push(`<tr class="rl-ev-afterrow">
            <th class="rl-ev-k" scope="row">${esc(t('ov.rlEvAfter'))}</th>
            <td class="rl-ev-per">${s.after.windows.map(w => period(w.from, w.to)).join('<br>')}</td>
            <td class="rl-ev-num">${esc(evDays(s.after.days))}</td>${evCells(s.after.delta, s.after.days)}</tr>`);
    }
    const summary = `<div class="rl-table-wrap"><table class="rl-table rl-ev-table">
        <thead><tr><th class="rl-ev-k"></th><th class="rl-ev-per">${esc(t('ov.rlEvPeriod'))}</th><th>${esc(t('ov.rlEvDays'))}</th>${evMatHead()}</tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>`;

    // 各關區段：段別用跨列的一格交代，不另插標題列；跨段（前段打完到後段開打）不算差值
    type SegRow = { part: number; name: string; ts: number; d: number[] | null; blank: boolean };
    const segRows: SegRow[] = s.segments.map(seg => ({
        part: seg.part, name: milestoneLabel(seg.to), ts: seg.to.ts,
        d: seg.delta, blank: seg.from === null || seg.crossPart,
    }));
    if (s.trailing) {
        const tr = s.trailing;
        const at = segRows.map(r => r.part).lastIndexOf(tr.part) + 1;
        segRows.splice(at, 0, { part: tr.part, name: t('ov.rlEvOpenSeg', { n: tr.mapNo }), ts: tr.to, d: tr.delta, blank: false });
    }
    const multi = opCount > 1;
    const segBody = segRows.map((r, i) => {
        const runStart = i === 0 || segRows[i - 1].part !== r.part;
        let run = 1;
        while (runStart && segRows[i + run]?.part === r.part) run++;
        return `<tr class="${runStart && i ? 'rl-ev-grp' : ''}">
            ${multi && runStart ? `<th class="rl-ev-ph" rowspan="${run}" scope="rowgroup">${esc(eventPartLabel(opCount, r.part))}</th>` : ''}
            <td class="rl-ev-pt">${esc(r.name)}</td><td class="rl-ev-per">${esc(evDateTime(r.ts, e.year))}</td>
            ${r.blank ? `<td colspan="${ALL_COLS.length}"></td>` : evCells(r.d, null)}</tr>`;
    }).join('');
    const segTable = `<div class="rl-table-wrap"><table class="rl-table rl-ev-table">
        <thead><tr>${multi ? '<th class="rl-ev-ph"></th>' : ''}<th class="rl-ev-pt">${esc(t('ov.rlEvPoint'))}</th>
            <th class="rl-ev-per">${esc(t('ov.rlEvTime'))}</th>${evMatHead()}</tr></thead>
        <tbody>${segBody}</tbody></table></div>`;

    return `${summary}<h4 class="rl-ev-h">${esc(t('ov.rlEvSegTitle'))}</h4>${segTable}`;
}

/** 比較：每次活動一列，列首只放年份季節短標（作戰名在左側清單）。點列首跳回該活動明細。 */
export function eventCompareHtml(entries: EventEntry[], selected: number | null): string {
    const pick = (s: EventSummary, kind: EvCmp): { d: number[] | null; days: number } | null => {
        const attack = s.attack, after = s.after;
        if (kind === 'attack') return attack ? { d: attack.delta, days: attack.days } : null;
        if (kind === 'after') return after ? { d: after.delta, days: after.days } : null;
        if (!attack) return null;
        // 沒有攻略後＝那段時間沒出擊，合計就等於攻略；有但不可考則整筆不可考
        return after
            ? { d: attack.delta && after.delta ? attack.delta.map((v, i) => v + after.delta![i]) : null, days: attack.days + after.days }
            : { d: attack.delta, days: attack.days };
    };
    const kinds: EvCmp[] = ['attack', 'after', 'both'];
    const rows = entries.map(e => {
        const days = kinds.map(k => {
            const x = pick(e.summary, k);
            return `<td class="rl-ev-num rl-ev-c-${k}">${x ? esc(evDays(x.days)) : '–'}</td>`;
        }).join('');
        const cells = kinds.map(k => {
            const x = pick(e.summary, k);
            return x ? evCells(x.d, x.days, ` rl-ev-c-${k}`)
                : ALL_COLS.map(() => `<td class="rl-td-mat rl-ev-c-${k}"><span class="dim">–</span></td>`).join('');
        }).join('');
        return `<tr class="rl-ev-crow${e.area === selected ? ' on' : ''}" data-area="${e.area}">
            <th class="rl-ev-k" scope="row"><button type="button" class="rl-ev-jump">${esc(e.termLabel)}</button></th>${days}${cells}</tr>`;
    }).join('');
    return `<div class="rl-table-wrap"><table class="rl-table rl-ev-table">
        <thead><tr><th class="rl-ev-k">${esc(t('ov.rlEvEvent'))}</th><th>${esc(t('ov.rlEvDays'))}</th>${evMatHead()}</tr></thead>
        <tbody>${rows}</tbody></table></div>`;
}

/**
 * 詳細清單的欄位開關（一項資材一顆圖示鈕，點了就開關該欄）。**只放圖示不放文字**
 * （使用者要求）——表頭同樣是純圖示，兩處一致；名稱靠 title 與上方圖表圖例補足。
 * 至少留一欄（全部關掉會變成一張只有時間的空表）。
 */
export function colRackHtml(cols: MatIndex[]): string {
    const on = new Set(cols);
    return `<div class="rl-colrack">
        <span class="rl-colrack-label">${esc(t('ov.rlColumns'))}</span>
        ${ALL_COLS.map(i => `<button type="button" class="rl-colbtn${on.has(i) ? ' on' : ''}"
            data-col="${i}" aria-pressed="${on.has(i)}" title="${esc(t(MAT_KEYS[i] + '.full'))}">
            ${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}</button>`).join('')}
    </div>`;
}

export function tableHtml(rows: DetailRow[], opts: RenderOpts): string {
    const cols = opts.cols;
    return `<table class="rl-table">
        <thead><tr>
            <th class="rl-th-time">${esc(t('ov.rlTime'))}</th>
            ${cols.map(i => `<th class="rl-th-mat" title="${esc(t(MAT_KEYS[i] + '.full'))}">`
        + `${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}</th>`).join('')}
        </tr></thead>
        <tbody>${rows.map(row => `
            ${row.milestones.map(m => `<tr class="rl-mark-row"><td colspan="${cols.length + 1}">
                <span class="rl-mark-badge">${esc(opts.areaName(m.area))}</span>
                <span class="rl-mark-name">${esc(milestoneLabel(m))}</span>
                <span class="dim">${esc(fmtTs(m.ts))}</span>
            </td></tr>`).join('')}
            <tr>
                <td class="rl-td-time">${esc(fmtTs(row.ts))}</td>
                ${cols.map(i => `<td class="rl-td-mat"><span class="rl-v">${esc(fmtNum(row.m[i] ?? 0))}</span>`
            + (opts.showDelta
                ? `<span class="rl-d ${row.d ? deltaClass(row.d[i]) : 'rl-flat'}">${row.d ? esc(fmtDelta(row.d[i])) : '–'}</span>`
                : '') + `</td>`).join('')}
            </tr>`).join('')}</tbody>
    </table>`;
}

/** 摘要列（目前餘額＋期間消長＋取樣範圍）。 */
export function summaryHtml(
    current: Sample, rangeDelta: number[] | null, samples: Sample[], clearable = false,
): string {
    const first = samples[0], last = samples[samples.length - 1];
    const meta = samples.length > 1 && first && last
        ? t('ov.rlSummary', { n: samples.length, from: fmtTs(first.ts), to: fmtTs(last.ts) })
        : first ? t('ov.rlSummaryOne', { n: samples.length, from: fmtTs(first.ts) }) : '';
    return `<div class="rl-summary">
        <div class="rl-sum-block">
            <span class="rl-sum-label">${esc(t('ov.rlCurrent'))}</span>
            <span class="rl-sum-chips">${ALL_COLS.map(i => matChip(i, fmtNum(current.m[i] ?? 0))).join('')}</span>
        </div>
        <div class="rl-sum-block">
            <span class="rl-sum-label">${esc(t('ov.rlRangeDelta'))}</span>
            <span class="rl-sum-chips">${deltaChips(rangeDelta)}</span>
        </div>
        <div class="rl-sum-meta dim">${esc(meta)}
            ${clearable ? `<button type="button" class="rs-mini rl-clear-custom" title="${esc(t('ov.rlRangeCustom'))}">×</button>` : ''}</div>
    </div>`;
}

// ── 離散資材分帳 ─────────────────────────────────────────────────────────

/** 分帳數字：正負號一律顯示（用真正的減號），0 照實顯示為 0（期間內有紀錄、真的是 0，不是缺值）。 */
const fmtSigned = (n: number) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? `−${fmtNum(-n)}` : '0');

/** 分帳表。null＝期間內餘額取樣不足，不以 0 頂替。三組（收入／支出／未歸因）之間有欄界（design-guidelines §4.1.2）。 */
/** pending：最後一筆餘額之後、還在等下一筆餘額才能對帳的紀錄。 */
export function ledgerHtml(
    ledger: MaterialLedger | null,
    pending?: { n: number; ts: number },
    opts?: { itemName?: (id: number) => string; subOpen?: boolean },
): string {
    if (!ledger) return `<div class="ov-empty">${esc(t('ov.rlLedgerNoData'))}</div>`;
    const { counts } = ledger;
    const th = (key: string, tip = '', sep = false) =>
        `<th${sep ? ' class="rl-lg-sep"' : ''}${tip ? ` title="${esc(t(tip))}"` : ''}>${esc(t(key))}</th>`;
    const td = (value: number, cls: string, sep = false, approx = false) =>
        `<td class="${sep ? 'rl-lg-sep ' : ''}${cls}">${approx && value !== 0 ? '≈' : ''}${esc(fmtSigned(value))}</td>`;
    const gain = (n: number, sep = false) => td(n, n > 0 ? 'rl-gain' : 'rl-flat', sep);
    const drain = (n: number, sep = false) => td(-n, n > 0 ? 'rl-drain' : 'rl-flat', sep);
    /** 改造欄是依改造消耗表推算的數字，非 0 加「≈」。 */
    const estimated = (n: number) => td(-n, n > 0 ? 'rl-drain' : 'rl-flat', false, true);
    const rows = ledger.rows.map(row => {
        const i = row.mat;
        return `<tr data-mat="${i}">
            <th class="rl-ledger-k" scope="row" title="${esc(t(MAT_KEYS[i] + '.full'))}">${matIconHtml(MAT_FILES[i], t(MAT_KEYS[i]))}</th>
            <td>${esc(fmtNum(row.opening))}</td>
            ${gain(row.income.quest, true)}${gain(row.income.expedition)}${gain(row.income.itemUse)}
            ${drain(row.spending.develop, true)}${drain(row.spending.build)}${drain(row.spending.improve)}${drain(row.spending.speedup)}${drain(row.spending.dock)}${estimated(row.spending.remodel)}
            ${td(row.route, deltaClass(row.route), true)}
            ${td(row.unattributed, `rl-ledger-un ${deltaClass(row.unattributed)}`, true)}
            <td class="rl-lg-sep">${esc(fmtNum(row.closing))}</td>
        </tr>`;
    }).join('');
    const resolveItemName = opts?.itemName ?? ((id: number) => useItemDisplayName(id, getLang()));
    const sep = getLang() === 'en' ? ' · ' : '・';
    const subHtml = ledger.itemBreakdown.length > 0 ? (() => {
        const sumStr = ledger.itemBreakdown
            .map(entry => `${resolveItemName(entry.itemId)} ${t('ov.rlLedgerItemSubCount', { n: entry.count })}`)
            .join(sep);
        const tot: [number, number, number, number] = [0, 0, 0, 0];
        const subRows = ledger.itemBreakdown.map(entry => {
            const cells = LEDGER_MATS.map((m, idx) => {
                const qty = entry.gained[m - 4] ?? 0;
                tot[idx] += qty;
                return gain(qty, idx === 0);
            }).join('');
            return `<tr><td class="rl-sub-name">${esc(resolveItemName(entry.itemId))}</td>`
                + `<td class="rl-sub-cnt">${esc(t('ov.rlLedgerItemSubCount', { n: entry.count }))}</td>${cells}</tr>`;
        }).join('');
        const matHeads = LEDGER_MATS.map((m, idx) =>
            `<th${idx === 0 ? ' class="rl-lg-sep"' : ''} title="${esc(t(MAT_KEYS[m] + '.full'))}"><span class="rl-sub-mat-hd">${matIconHtml(MAT_FILES[m], t(MAT_KEYS[m]))}</span></th>`,
        ).join('');
        const totCells = tot.map((qty, idx) => gain(qty, idx === 0)).join('');
        return `<details class="rl-ledger-sub"${opts?.subOpen ? ' open' : ''}>
            <summary><span class="rl-ledger-sub-title">${esc(t('ov.rlLedgerItemSubTitle'))}</span>
                <span class="rl-ledger-sub-summary">${esc(sumStr)}</span></summary>
            <div class="rl-ledger-sub-body"><div class="rl-table-wrap"><table class="rl-table rl-ledger-table rl-ledger-sub-table">
                <thead><tr><th class="rl-sub-name">${esc(t('ov.rlLedgerItemColName'))}</th><th>${esc(t('ov.rlLedgerItemColCount'))}</th>${matHeads}</tr></thead>
                <tbody>${subRows}
                    <tr class="rl-sub-total"><td class="rl-sub-name">${esc(t('ov.rlLedgerItemTotal'))}</td>
                        <td class="rl-sub-cnt">${esc(t('ov.rlLedgerItemSubCount', { n: counts.itemUse }))}</td>${totCells}</tr>
                </tbody>
            </table></div></div>
        </details>`;
    })() : '';
    return `<div class="rl-ledger-meta dim">
            <span>${esc(t('ov.rlLedgerRange', {
        from: fmtTs(ledger.fromTs), to: fmtTs(ledger.toTs),
        sorties: counts.sorties, factory: counts.factory, exp: counts.expeditions, quest: counts.questClears, itemUse: counts.itemUse,
    }))}</span>
            ${counts.questUnknown > 0 ? `<span class="rl-ledger-q">${esc(t('ov.rlLedgerQuestUnknown', { n: counts.questUnknown }))}</span>` : ''}
            ${counts.remodelUnknown > 0 ? `<span class="rl-ledger-q">${esc(t('ov.rlLedgerRemodelUnknown', { n: counts.remodelUnknown }))}</span>` : ''}
            ${counts.routeUnknown > 0 ? `<span class="rl-ledger-q">${esc(t('ov.rlBasicRouteUnknown', { n: counts.routeUnknown }))}</span>` : ''}
        </div>
        ${pending && pending.n > 0 ? `<div class="rl-ledger-meta rl-ledger-pending">${esc(t('ov.rlLedgerPending', { n: pending.n, ts: fmtTs(pending.ts) }))}</div>` : ''}
        <div class="rl-table-wrap"><table class="rl-table rl-ledger-table">
            <thead><tr><th class="rl-th-time"></th>${th('ov.rlLedgerOpening')}
                ${th('ov.rlLedgerQuest', 'ov.rlLedgerQuestTip', true)}${th('ov.rlLedgerExpedition', 'ov.rlLedgerExpeditionTip')}${th('ov.rlLedgerItemUse', 'ov.rlLedgerItemUseTip')}
                ${th('ov.rlLedgerDevelop', '', true)}${th('ov.rlLedgerBuild')}${th('ov.rlLedgerImprove')}${th('ov.rlLedgerSpeedup', 'ov.rlLedgerSpeedupTip')}${th('ov.rlLedgerDock', 'ov.rlLedgerDockTip')}${th('ov.rlLedgerRemodel', 'ov.rlLedgerRemodelTip')}
                ${th('ov.rlBasicRoute', 'ov.rlLedgerRouteTip', true)}
                ${th('ov.rlLedgerUnattributed', 'ov.rlLedgerUnattributedTip', true)}${th('ov.rlLedgerClosing', '', true)}</tr></thead>
            <tbody>${rows}</tbody>
        </table></div>
        ${subHtml}
        <p class="ov-note rl-ledger-note">${esc(t('ov.rlLedgerNote'))}</p>`;
}

// ── 基本資源分帳 ─────────────────────────────────────────────────────────

/**
 * 基本資源分帳表。欄位與離散資材分帳同一套慣例：正負號一律顯示、數字欄右對齊、組間分隔線。
 * 自然回復、出擊與基地補充三欄含推算，非 0 加「≈」；司令部等級未知時自然回復欄寫「不可考」。
 * 道具明細只在離散資材分帳折疊呈現，這裡只列「道具」合計，不在兩處重複列出（同一事實只完整呈現一次）。
 */
export function basicLedgerHtml(ledger: BasicLedger | null): string {
    if (!ledger) return `<div class="ov-empty">${esc(t('ov.rlLedgerNoData'))}</div>`;
    const { counts } = ledger;
    const th = (key: string, tip = '', sep = false) =>
        `<th${sep ? ' class="rl-lg-sep"' : ''}${tip ? ` title="${esc(t(tip))}"` : ''}>${esc(t(key))}</th>`;
    const td = (value: number, cls: string, sep = false, approx = false) =>
        `<td class="${sep ? 'rl-lg-sep ' : ''}${cls}">${approx && value !== 0 ? '≈' : ''}${esc(fmtSigned(value))}</td>`;
    const gain = (n: number, sep = false, approx = false) => td(n, n > 0 ? 'rl-gain' : 'rl-flat', sep, approx);
    const drain = (n: number, sep = false, approx = false) => td(-n, n > 0 ? 'rl-drain' : 'rl-flat', sep, approx);
    const rows = ledger.rows.map(row => `<tr data-mat="${row.mat}">
            <th class="rl-ledger-k" scope="row" title="${esc(t(MAT_KEYS[row.mat] + '.full'))}">${matIconHtml(MAT_FILES[row.mat], t(MAT_KEYS[row.mat]))}</th>
            <td>${esc(fmtNum(row.opening))}</td>
            ${row.regen === null
        ? `<td class="rl-lg-sep rl-flat" title="${esc(t('ov.rlBasicRegenNATip'))}">${esc(t('ov.rlBasicRegenNA'))}</td>`
        : gain(row.regen, true, true)}${gain(row.income.quest)}${gain(row.income.expedition)}${gain(row.income.itemUse)}
            ${drain(row.spending.sortie, true, true)}${drain(row.spending.factory)}${drain(row.spending.remodel)}${drain(row.spending.airSupply, false, true)}
            ${td(row.route, deltaClass(row.route), true)}
            ${td(row.unattributed, `rl-ledger-un ${deltaClass(row.unattributed)}`, true)}
            <td class="rl-lg-sep">${esc(fmtNum(row.closing))}</td>
        </tr>`).join('');
    const notes = [
        counts.questUnknown > 0 ? t('ov.rlLedgerQuestUnknown', { n: counts.questUnknown }) : '',
        counts.remodelUnknown > 0 ? t('ov.rlLedgerRemodelUnknown', { n: counts.remodelUnknown }) : '',
        counts.routeUnknown > 0 ? t('ov.rlBasicRouteUnknown', { n: counts.routeUnknown }) : '',
        counts.airSupplyUnknown > 0 ? t('ov.rlBasicAirUnknown', { n: counts.airSupplyUnknown }) : '',
    ].filter(Boolean);
    return `<div class="rl-ledger-meta dim">
            <span>${esc(t('ov.rlBasicRange', {
        from: fmtTs(ledger.fromTs), to: fmtTs(ledger.toTs),
        sorties: counts.sorties, factory: counts.factory, exp: counts.expeditions, quest: counts.questClears, itemUse: counts.itemUse,
    }))}</span>
            ${notes.map(note => `<span class="rl-ledger-q">${esc(note)}</span>`).join('')}
        </div>
        <div class="rl-table-wrap"><table class="rl-table rl-ledger-table">
            <thead><tr><th class="rl-th-time"></th>${th('ov.rlLedgerOpening')}
                ${th('ov.rlBasicRegen', 'ov.rlBasicRegenTip', true)}${th('ov.rlLedgerQuest', 'ov.rlLedgerQuestTip')}${th('ov.rlLedgerExpedition', 'ov.rlLedgerExpeditionTip')}${th('ov.rlLedgerItemUse', 'ov.rlLedgerItemUseTip')}
                ${th('ov.rlBasicSortie', 'ov.rlBasicSortieTip', true)}${th('ov.rlBasicFactory', 'ov.rlBasicFactoryTip')}${th('ov.rlLedgerRemodel', 'ov.rlBasicRemodelTip')}${th('ov.rlBasicLbas', 'ov.rlBasicLbasTip')}
                ${th('ov.rlBasicRoute', 'ov.rlBasicRouteTip', true)}
                ${th('ov.rlLedgerUnattributed', 'ov.rlBasicUnattributedTip', true)}${th('ov.rlLedgerClosing', '', true)}</tr></thead>
            <tbody>${rows}</tbody>
        </table></div>
        <p class="ov-note rl-ledger-note">${esc(t('ov.rlBasicNote'))}</p>`;
}

/**
 * 溢出提醒：兩份分帳共同算出、只在這裡呈現一次。兩種——持有量超過自然回復上限（基本資源，不再自然回復）、
 * 持有量已達蓄積上限（收入可能溢出）。持有量超過上限是合法狀態，文案只陳述事實，不當成錯誤。
 * 離散資材沒有自然回復，只有蓄積上限那一種。
 * 沒有任何提醒時回空字串（呼叫端隱藏容器）。
 */
export function overflowHtml(basic: BasicLedger | null, special: MaterialLedger | null): string {
    // 自然回復上限對四種基本資源相同：句子只寫一次，各資源只列期間少回復的量
    const stalled = (basic?.rows ?? []).filter(row => row.naturalCap !== null && row.closing >= row.naturalCap);
    const lines = stalled.length ? [`<li>
        <span class="rl-ov-part">${esc(t('ov.rlOvNatural', { cap: fmtNum(stalled[0].naturalCap!) }))}</span>
        ${stalled.some(row => row.stalledRegen) ? `<span class="rl-ov-part dim">${esc(t('ov.rlOvLost'))}</span>` : ''}
        ${stalled.map(row => matChip(row.mat, row.stalledRegen ? `≈${fmtNum(row.stalledRegen)}` : '')).join('')}</li>`] : [];
    for (const row of [...basic?.rows ?? [], ...special?.rows ?? []]) {
        const parts: string[] = [];
        const cap = hardCapOf(row.mat);
        if (row.closing >= cap) parts.push(t('ov.rlOvHard', { cap: fmtNum(cap) }));
        if (row.fullIncome > 0) parts.push(t('ov.rlOvIncome', { n: `+${fmtNum(row.fullIncome)}` }));
        if (parts.length) {
            lines.push(`<li><span class="rl-ov-mat" title="${esc(t(MAT_KEYS[row.mat] + '.full'))}">${matIconHtml(MAT_FILES[row.mat], t(MAT_KEYS[row.mat]))}</span>
            ${parts.map(part => `<span class="rl-ov-part">${esc(part)}</span>`).join('')}</li>`);
        }
    }
    if (!lines.length) return '';
    return `<div class="rl-ov-title">${esc(t('ov.rlOvTitle'))}</div><ul class="rl-ov-list">${lines.join('')}</ul>`;
}

/** 工具列（分區與離線預覽共用同一份 markup）。 */
export function shellHtml(prefs = defaultPrefs()): string {
    return `<div class="rl">
        <p class="ov-note">${esc(t('ov.rlIntro'))}</p>
        <div class="ov-toolbar rl-bar">
            <span class="rl-label">${esc(t('ov.rlRange'))}</span>
            <div class="rs-seg rl-range">${RANGES.map(r =>
        `<button type="button" data-range="${r.key}" class="${prefs.range === r.key ? 'on' : ''}">${esc(t(r.labelKey))}</button>`).join('')}</div>
            <label class="rs-inline" title="${esc(t('ov.rlGranTip'))}"><span>${esc(t('ov.rlGranularity'))}</span>
                <select class="rl-gran">
                    <option value="raw">${esc(t('ov.rlGranRaw'))}</option>
                    <option value="hour">${esc(t('ov.rlGranHour'))}</option>
                    <option value="day">${esc(t('ov.rlGranDay'))}</option>
                </select></label>
            <label class="rs-inline"><input type="checkbox" class="rl-delta" ${prefs.showDelta ? 'checked' : ''}><span>${esc(t('ov.rlShowDelta'))}</span></label>
            <label class="rs-inline" title="${esc(t('ov.rlMarksTip'))}"><input type="checkbox" class="rl-marks" ${prefs.marks ? 'checked' : ''}><span>${esc(t('ov.rlMarks'))}</span></label>
            <label class="rs-inline"><span>${esc(t('ov.rlPageSize'))}</span>
                <select class="rl-size">${PAGE_SIZES.map(s =>
                `<option value="${s}">${s === 0 ? esc(t('ov.rlAll')) : s}</option>`).join('')}</select></label>
            <span class="grow"></span>
            ${csvMenuHtml([{ cls: 'rl-csv', label: t('ov.csvDownload') }, { cls: 'rl-copy', label: t('ov.csvCopy'), keepOpen: true }])}
        </div>
        <div class="rl-body"><div class="rl-top"></div>
            <div class="rl-overflow" hidden></div>
            <details class="rl-ledger rl-basic" open><summary>${esc(t('ov.rlBasicTitle'))}</summary><div class="rl-basic-body"></div></details>
            <details class="rl-ledger" open><summary>${esc(t('ov.rlLedgerTitle'))}</summary><div class="rl-ledger-body"></div></details>
            ${eventsShellHtml(prefs)}<div class="rl-bottom"></div></div>
    </div>`;
}

/** 詳細清單的列（把里程碑掛到「它之後最近的那一列」——那才是通關後的第一個觀測值）。 */
export function buildDetailRows(view: Sample[], milestones: Milestone[]): DetailRow[] {
    if (!view.length) return [];
    const lo = view[0].ts, hi = view[view.length - 1].ts;
    const byRow = new Map<number, Milestone[]>();
    for (const m of milestones) {
        if (m.ts < lo || m.ts > hi) continue;
        const row = view.find(s => s.ts >= m.ts) ?? view[view.length - 1];
        const list = byRow.get(row.ts);
        if (list) list.push(m); else byRow.set(row.ts, [m]);
    }
    return view.map((s, i) => ({
        ts: s.ts,
        m: s.m,
        d: i === 0 ? null : delta(view[i - 1], s),
        milestones: byRow.get(s.ts) ?? [],
    })).reverse();   // 新的在上
}

export const resourceLogSection: OverviewSection = {
    id: 'resource-log',
    titleKey: 'ov.resourceLog',
    async render(el, ctx) {
        // **先畫殼、再讀資料**（同 sortie／exped）：DB 阻塞時工具列仍可見。
        const prefs = loadPrefs();
        el.innerHTML = shellHtml(prefs);

        const body = el.querySelector<HTMLDivElement>('.rl-body')!;
        // 結果區拆成上下兩塊：活動資源消耗夾在中間、只建一次（它有搜尋框與篩選，不能跟著重繪）
        const top = el.querySelector<HTMLDivElement>('.rl-top')!;
        const ledgerBody = el.querySelector<HTMLDivElement>('.rl-ledger-body')!;
        const basicBody = el.querySelector<HTMLDivElement>('.rl-basic-body')!;
        const overflow = el.querySelector<HTMLDivElement>('.rl-overflow')!;
        const bottom = el.querySelector<HTMLDivElement>('.rl-bottom')!;
        const evSec = el.querySelector<HTMLElement>('.rl-ev')!;
        const granSel = el.querySelector<HTMLSelectElement>('.rl-gran')!;
        const sizeSel = el.querySelector<HTMLSelectElement>('.rl-size')!;
        granSel.value = prefs.gran;
        sizeSel.value = String(prefs.size);
        top.innerHTML = `<div class="ov-empty">${esc(t('ov.loading'))}</div>`;
        ledgerBody.innerHTML = `<div class="ov-empty">${esc(t('ov.loading'))}</div>`;
        basicBody.innerHTML = ledgerBody.innerHTML;
        evSec.hidden = !prefs.marks;

        let all: Sample[] = [];
        let periods: ReturnType<typeof buildEventPeriods> = [];
        let allMilestones: Milestone[] = [];
        const opts: RenderOpts = {
            cols: prefs.cols,
            showDelta: prefs.showDelta,
            areaName: area => eventTermLabel(area, t) ?? ctx.state.mapAreaName(area),
        };
        let entries: EventEntry[] = [];
        let selected: number | null = null;
        /** 指定期間（按「只看這次活動」設定）；非 null 時蓋過 prefs.range。 */
        let custom: { from: number; to: number } | null = null;
        let page = 1;
        /** 目前期間內、已依粒度收斂的樣本（清單與圖表共用）。 */
        let view: Sample[] = [];
        /** 圖表實際畫的（抽稀後）樣本與各格幾何，供十字準線查詢。 */
        let chartSamples: Sample[] = [];
        let geo: MultiChartGeometry | null = null;

        function rangeBounds(): { from: number; to: number } {
            if (custom) return custom;
            const to = all[all.length - 1].ts;
            const days = RANGES.find(r => r.key === prefs.range)?.days ?? 0;
            return { from: days ? to - days * DAY_MS : all[0].ts, to };
        }

        /** 分帳的來源表（不含餘額樣本）；null＝尚未讀完。 */
        type LedgerSource = Omit<LedgerInputs, 'samples' | 'expeditions' | 'sortieBills'> & {
            expeditions: BasicLedgerInputs['expeditions'] & LedgerInputs['expeditions'];
            sortieBills: (BasicLedgerInputs['sortieBills'][number] & LedgerInputs['sortieBills'][number])[];
            basicReward: BasicLedgerInputs['questReward'];
            basicRemodelCost: BasicLedgerInputs['remodelCost'];
        };
        let ledgerSrc: LedgerSource | null = null;
        let ledgerError: string | null = null;
        /** 道具兌換明細的折疊狀態：預設收合，重繪前先讀回以免被 kc:live 洗掉（§4.2）。 */
        let itemSubOpen = false;

        /** 只重繪兩個分帳本體與溢出提醒，`<details>` 本身不動（收合狀態屬於玩家）。 */
        function drawLedger() {
            const prevSub = ledgerBody.querySelector<HTMLDetailsElement>('.rl-ledger-sub');
            if (prevSub) itemSubOpen = prevSub.open;
            const note = ledgerError ? t('ov.loadFailed', { msg: ledgerError })
                : !all.length ? t('ov.rlNone') : !ledgerSrc ? t('ov.loading') : '';
            if (note || !ledgerSrc) {
                basicBody.innerHTML = ledgerBody.innerHTML = `<div class="ov-empty">${esc(note)}</div>`;
                overflow.hidden = true;
                return;
            }
            const { from, to } = rangeBounds();
            // 期間一路到最新餘額時，才提醒之後還有幾筆在等下一筆餘額；看過去某段時不相干。
            const last = all[all.length - 1].ts;
            const pending = to >= last ? { n: countRecordsAfter(ledgerSrc, last), ts: last } : undefined;
            const special = buildMaterialLedger({ samples: all, ...ledgerSrc }, from, to);
            // 司令部等級預設為 1：還沒收到過帶等級的封包時視為未知，不拿 1 級的上限去推算
            const hqLv = ctx.state.hqLv > 1 ? ctx.state.hqLv : null;
            const basic = buildBasicLedger({
                samples: all, hqLv, ...ledgerSrc, questReward: ledgerSrc.basicReward, remodelCost: ledgerSrc.basicRemodelCost,
            }, from, to);
            basicBody.innerHTML = basicLedgerHtml(basic);
            ledgerBody.innerHTML = ledgerHtml(special, pending, {
                itemName: id => useItemDisplayName(id, getLang(), ctx.state.useItemName(id)),
                subOpen: itemSubOpen,
            });
            overflow.innerHTML = overflowHtml(basic, special);
            overflow.hidden = !overflow.innerHTML;
        }

        const detailRows = () => buildDetailRows(view, prefs.marks ? allMilestones : []);

        function draw(keepScroll = false) {
            drawLedger();
            if (!all.length) {
                top.innerHTML = `<div class="ov-empty">${esc(t('ov.rlNone'))}</div>`;
                bottom.innerHTML = '';
                return;
            }
            const scroll = keepScroll ? body.scrollTop : 0;
            const { from, to } = rangeBounds();
            view = bucketSamples(all.filter(s => s.ts >= from && s.ts <= to), prefs.gran);
            chartSamples = downsample(view, MAX_POINTS);
            geo = chartGeo(chartSamples, prefs.series, from, to);
            opts.cols = prefs.cols;
            opts.showDelta = prefs.showDelta;

            const rows = detailRows();
            const p = paginate(rows, prefs.size, page);
            page = p.page;

            top.innerHTML =
                summaryHtml(all[all.length - 1], delta(view[0] ?? null, view[view.length - 1] ?? null), view, !!custom)
                + chartHtml(chartSamples, geo, prefs.series, all[all.length - 1]);
            bottom.innerHTML =
                colRackHtml(prefs.cols)
                + `<div class="rl-table-wrap">${tableHtml(p.rows, opts)}</div>`
                + (prefs.size && p.pageCount > 1 ? `<div class="rs-pager rl-pager">
                    <button type="button" class="ov-btn rl-page" data-step="-1" ${page <= 1 ? 'disabled' : ''}>${esc(t('ov.rlPagePrev'))}</button>
                    <span class="dim">${esc(t('ov.rlPageOf', { page, total: p.pageCount }))}</span>
                    <button type="button" class="ov-btn rl-page" data-step="1" ${page >= p.pageCount ? 'disabled' : ''}>${esc(t('ov.rlPageNext'))}</button>
                </div>` : '');

            if (keepScroll) body.scrollTop = scroll;
        }

        // ── 十字準線 ─────────────────────────────────────────────────
        // 所有序列共用同一組 x 座標，故只要算一次索引就能同時標出每條線在該時刻的點。
        function moveCrosshair(clientX: number) {
            const svg = body.querySelector<SVGSVGElement>('.rl-svg');
            if (!svg || !geo || !geo.xs.length) return;
            const rect = svg.getBoundingClientRect();
            const vx = ((clientX - rect.left) / Math.max(1, rect.width)) * BOX.width;
            const index = nearestIndex(geo.xs, vx);
            if (index < 0) return;
            const sample = chartSamples[index];
            const x = geo.xs[index];

            const cross = svg.querySelector<SVGLineElement>('.rl-cross');
            if (cross) {
                cross.setAttribute('x1', String(x));
                cross.setAttribute('x2', String(x));
                cross.removeAttribute('hidden');
            }
            const byKey = new Map(geo.series.map(sg => [sg.key, sg]));
            for (const dot of svg.querySelectorAll<SVGCircleElement>('.rl-cursor')) {
                const point = byKey.get(Number(dot.dataset.cursor))?.points[index];
                if (!point) { dot.setAttribute('hidden', ''); continue; }
                dot.setAttribute('cx', String(point.x));
                dot.setAttribute('cy', String(point.y));
                dot.removeAttribute('hidden');
            }

            const tip = body.querySelector<HTMLDivElement>('.rl-tip');
            if (!tip) return;
            // 提示框只列顯示中的序列——關掉的線不在圖上，列在這裡只會讓人找不到它
            tip.innerHTML = `<div class="rl-tip-time">${esc(fmtTs(sample.ts))}</div>`
                + `<div class="rl-tip-chips">${prefs.series.map(i =>
                    `<span class="rl-tip-row"><span class="rl-swatch rl-s${i}"></span>`
                    + matChip(i, fmtNum(sample.m[i] ?? 0)) + '</span>').join('')}</div>`;
            tip.hidden = false;
            const host = body.getBoundingClientRect();
            tip.style.left = `${Math.max(0, Math.min(host.width - tip.offsetWidth, clientX - host.left + 15.4))}px`;
            tip.style.top = `${svg.getBoundingClientRect().top - host.top + 8.8}px`;
        }

        function clearCrosshair() {
            for (const node of body.querySelectorAll<SVGElement>('.rl-cross, .rl-cursor')) {
                node.setAttribute('hidden', '');
            }
            const tip = body.querySelector<HTMLDivElement>('.rl-tip');
            if (tip) tip.hidden = true;
        }

        // ── 綁定（控制項只建一次；結果區一律事件委派，見 design-guidelines §4.2）──
        el.querySelector('.rl-range')!.addEventListener('click', ev => {
            const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-range]');
            if (!btn) return;
            prefs.range = btn.dataset.range!;
            custom = null;
            page = 1;
            savePrefs(prefs);
            el.querySelectorAll<HTMLButtonElement>('.rl-range button')
                .forEach(b => b.classList.toggle('on', b === btn));
            draw();
        });
        granSel.addEventListener('change', () => {
            prefs.gran = granSel.value as Granularity;
            page = 1; savePrefs(prefs); draw();
        });
        sizeSel.addEventListener('change', () => {
            prefs.size = Number(sizeSel.value) as PageSize;
            page = 1; savePrefs(prefs); draw();
        });
        el.querySelector<HTMLInputElement>('.rl-delta')!.addEventListener('change', ev => {
            prefs.showDelta = (ev.target as HTMLInputElement).checked;
            savePrefs(prefs); draw(true);
        });
        el.querySelector<HTMLInputElement>('.rl-marks')!.addEventListener('change', ev => {
            prefs.marks = (ev.target as HTMLInputElement).checked;
            evSec.hidden = !prefs.marks;
            savePrefs(prefs); draw();
        });

        // ── 活動資源消耗（清單＋明細／比較）────────────────────────────
        const evList = evSec.querySelector<HTMLDivElement>('.rl-ev-list')!;
        const evDetail = evSec.querySelector<HTMLDivElement>('.rl-ev-detail')!;
        const evCmp = evSec.querySelector<HTMLDivElement>('.rl-ev-cmp')!;
        const evQuery = evSec.querySelector<HTMLInputElement>('.rl-ev-q')!;
        const evYear = evSec.querySelector<HTMLSelectElement>('.rl-ev-fyear')!;
        const evSeason = evSec.querySelector<HTMLSelectElement>('.rl-ev-fseason')!;
        const evCount = evSec.querySelector<HTMLSpanElement>('.rl-ev-count')!;

        /** 篩選只切 hidden：輸入框、捲動位置與年份的展開狀態都不能被重繪洗掉。 */
        function applyEvFilter() {
            const q = evQuery.value.trim().toLowerCase();
            const year = evYear.value, season = evSeason.value;
            const active = !!(q || year || season);
            const visible = new Set<string>();
            for (const item of evList.querySelectorAll<HTMLButtonElement>('.rl-ev-item')) {
                const ok = (!q || item.dataset.search!.includes(q))
                    && (!year || item.dataset.year === year) && (!season || item.dataset.season === season);
                item.hidden = !ok;
                if (ok) visible.add(item.dataset.area!);
            }
            for (const group of evList.querySelectorAll<HTMLDetailsElement>('.rl-ev-year')) {
                const n = [...group.querySelectorAll<HTMLElement>('.rl-ev-item')].filter(x => !x.hidden).length;
                group.hidden = n === 0;
                if (active && n) group.open = true;
                group.querySelector('.rl-ev-ycount')!.textContent = String(n);
            }
            for (const row of evCmp.querySelectorAll<HTMLTableRowElement>('.rl-ev-crow')) row.hidden = !visible.has(row.dataset.area!);
            const empty = evList.querySelector<HTMLElement>('.rl-ev-empty');
            if (empty) empty.hidden = visible.size > 0 || !entries.length;
            evCount.textContent = entries.length ? t('ov.rlEvCount', { n: visible.size, total: entries.length }) : '';
        }

        function selectEvent(area: number) {
            selected = area;
            const entry = entries.find(e => e.area === area);
            evDetail.innerHTML = entry ? eventDetailHtml(entry) : '';
            for (const item of evList.querySelectorAll<HTMLButtonElement>('.rl-ev-item')) {
                const on = Number(item.dataset.area) === area;
                item.classList.toggle('on', on);
                item.setAttribute('aria-pressed', String(on));
            }
            for (const row of evCmp.querySelectorAll<HTMLTableRowElement>('.rl-ev-crow')) {
                row.classList.toggle('on', Number(row.dataset.area) === area);
            }
        }

        function setEvSeg(key: 'view' | 'cmp' | 'mode', value: string) {
            evSec.dataset[`ev${key[0].toUpperCase()}${key.slice(1)}`] = value;
            for (const b of evSec.querySelectorAll<HTMLButtonElement>(`button[data-ev-${key}]`)) {
                b.classList.toggle('on', b.getAttribute(`data-ev-${key}`) === value);
            }
            if (key === 'view') prefs.evView = value as EvView;
            if (key === 'cmp') prefs.evCmp = value as EvCmp;
            if (key === 'mode') prefs.evAvg = value === 'avg';
            savePrefs(prefs);
        }

        evQuery.addEventListener('input', applyEvFilter);
        evYear.addEventListener('change', applyEvFilter);
        evSeason.addEventListener('change', applyEvFilter);
        evSec.addEventListener('click', ev => {
            const target = ev.target as HTMLElement;
            const segBtn = target.closest<HTMLButtonElement>('button[data-ev-view],button[data-ev-cmp],button[data-ev-mode]');
            if (segBtn) {
                const key = segBtn.dataset.evView ? 'view' : segBtn.dataset.evCmp ? 'cmp' : 'mode';
                setEvSeg(key, segBtn.getAttribute(`data-ev-${key}`)!);
                return;
            }
            const item = target.closest<HTMLButtonElement>('.rl-ev-item');
            if (item) { selectEvent(Number(item.dataset.area)); return; }
            const jump = target.closest<HTMLButtonElement>('.rl-ev-jump');
            if (jump) {
                const area = Number(jump.closest<HTMLElement>('.rl-ev-crow')!.dataset.area);
                selectEvent(area);
                setEvSeg('view', 'detail');
                const card = evList.querySelector<HTMLElement>(`.rl-ev-item[data-area="${area}"]`);
                if (card) {
                    card.closest('details')!.open = true;
                    card.scrollIntoView({ block: 'nearest' });
                }
                return;
            }
            if (target.closest('.rl-only')) {
                const entry = entries.find(e => e.area === selected);
                if (!entry || !all.length) return;
                // 要看得出「開打前的水位」，故區間往前後各留一小時餘裕
                custom = { from: entry.summary.span.from - 3_600_000, to: entry.summary.span.to + 3_600_000 };
                page = 1;
                draw();
            }
        });

        /** 資料讀完後填清單、比較表與篩選選項（只做一次；之後的互動都只切狀態）。 */
        function fillEvents(markRows: ResourceMarkRow[], sortieRows: { ts: number; map: string }[]) {
            entries = buildEventEntries(periods, all, markRows, sortieRows,
                area => ctx.state.masterMapAreas.get(area), area => ctx.state.mapAreaName(area));
            const options = eventFilterOptions(entries);
            evYear.innerHTML = options.years;
            evSeason.innerHTML = options.seasons;
            selected = entries[0]?.area ?? null;
            evList.innerHTML = eventListHtml(entries, selected);
            evCmp.innerHTML = entries.length ? eventCompareHtml(entries, selected) : '';
            evSec.querySelector<HTMLElement>('.rl-ev-main')!.hidden = !entries.length;
            if (selected !== null) selectEvent(selected);
            applyEvFilter();
        }

        const csv = () => toCsv(
            detailRows(), prefs.cols,
            { time: t('ov.rlTime'), mats: MAT_KEYS.map(k => t(k + '.full')) },
            prefs.showDelta,
        );
        bindCsvMenu(el, ctx.signal);
        el.querySelector<HTMLButtonElement>('.rl-csv')!.addEventListener('click', () =>
            downloadText(`kanmusu-resources-${new Date().toISOString().slice(0, 10)}.csv`, csv(), 'text/csv'));
        el.querySelector<HTMLButtonElement>('.rl-copy')!.addEventListener('click', ev =>
            copyWithFeedback(ev.currentTarget as HTMLButtonElement, csv(), t('ov.rlCopied')));

        /** 圖例開關。結果區每次重繪都換掉子元素，故走事件委派。 */
        function setSeries(next: MatIndex[]) {
            if (!next.length) return;   // 全部關掉會變成一張空白圖，至少留一條
            prefs.series = ALL_COLS.filter(i => next.includes(i));
            savePrefs(prefs);
            draw(true);
        }

        body.addEventListener('click', ev => {
            const target = ev.target as HTMLElement;
            const leg = target.closest<HTMLButtonElement>('.rl-leg');
            if (leg) {
                const i = Number(leg.dataset.series) as MatIndex;
                setSeries(prefs.series.includes(i)
                    ? prefs.series.filter(x => x !== i) : [...prefs.series, i]);
                return;
            }
            if (target.closest('.rl-series-all')) { setSeries([...ALL_COLS]); return; }
            // 「只看四大資源」：燃彈鋼鋁量級相近，這是最常用的一組
            if (target.closest('.rl-series-main')) { setSeries([0, 1, 2, 3]); return; }
            // 詳細清單的欄位開關（純圖示鈕）。至少留一欄，全部關掉會變成一張只有時間的空表
            const colBtn = target.closest<HTMLButtonElement>('.rl-colbtn');
            if (colBtn) {
                const i = Number(colBtn.dataset.col) as MatIndex;
                const next = prefs.cols.includes(i) ? prefs.cols.filter(x => x !== i) : [...prefs.cols, i];
                if (!next.length) return;
                prefs.cols = ALL_COLS.filter(x => next.includes(x));
                savePrefs(prefs);
                draw(true);
                return;
            }
            if (target.closest('.rl-clear-custom')) { custom = null; page = 1; draw(); return; }
            const pager = target.closest<HTMLButtonElement>('.rl-page');
            if (pager) { page += Number(pager.dataset.step); draw(); }
        });
        body.addEventListener('pointermove', ev => {
            if ((ev.target as HTMLElement).closest('.rl-chart')) moveCrosshair(ev.clientX);
            else clearCrosshair();
        });
        body.addEventListener('pointerleave', clearCrosshair);

        try {
            const [rawRows, markRows] = await Promise.all([
                db.resources.orderBy('ts').toArray() as Promise<ResourceRow[]>,
                db.resourceMarks.orderBy('ts').toArray() as Promise<ResourceMarkRow[]>,
            ]);
            all = normalizeSamples(rawRows);
            periods = buildEventPeriods(markRows, all);
            allMilestones = periods.flatMap(p => p.milestones);
            draw();
            // 「攻略後」要知道最後一次出擊活動海域的時刻；只讀最早一次活動之後的出擊紀錄
            const since = periods.length ? Math.min(...periods.map(p => p.startTs)) : Infinity;
            const sortieRows = Number.isFinite(since)
                ? await db.sorties.where('ts').aboveOrEqual(since).toArray() as { ts: number; map: string }[]
                : [];
            fillEvents(markRows, sortieRows.filter(r => Number(r.map.split('-')[0]) >= 10));
        } catch (error) {
            const msg = `<div class="ov-empty">${esc(t('ov.loadFailed', { msg: String((error as Error)?.message ?? error) }))}</div>`;
            top.innerHTML = msg;
            evList.innerHTML = msg;
            // 餘額沒讀到就沒有分帳可做；餘額已讀到（只是後面的出擊紀錄失敗）則分帳照常載入
            if (!all.length) ledgerError = String((error as Error)?.message ?? error);
        }

        // 分帳的來源表獨立讀取：失敗只影響這一塊，不拖垮上方圖表與下方清單。
        // 只讀最早樣本之後的列——更早的事件不可能落在任何期間內。
        async function loadLedgerSources() {
            try {
                const since = all[0].ts;
                const [factory, expeditions, observed, seen, itemUses, materialUse, sortieBills] = await Promise.all([
                    db.factory.where('ts').aboveOrEqual(since).toArray(),
                    db.expeditions.where('ts').aboveOrEqual(since).toArray(),
                    db.questObserved.where('ts').aboveOrEqual(since).toArray(),
                    db.questSeen.toArray(),
                    db.itemUse.where('ts').aboveOrEqual(since).toArray(),
                    db.materialUse.where('ts').aboveOrEqual(since).toArray(),
                    db.sortieBills.where('ts').aboveOrEqual(since).toArray(),
                ]);
                const titles = new Map(seen.flatMap(row => (row.title ? [[row.questNo, row.title] as const] : [])));
                ledgerSrc = {
                    factory: factory.map(({ ts, kind, used }) => ({ ts, kind, used })),
                    expeditions: expeditions.map(({ ts, items, resources }) => ({ ts, items, resources })),
                    questClears: observed.map(({ ts, questNo, m }) => (m ? { ts, questNo, m } : { ts, questNo })),
                    questReward: catalogQuestReward(titles),
                    itemUses: itemUses.map(({ ts, itemId, m }) => ({ ts, itemId, m })),
                    materialUse,
                    remodelCost: remodelCostResolver(ctx.state),
                    sortieBills: sortieBills.map(({ ts, payable, balanceDelta, specialDelta, support }) => ({
                        ts, payable, balanceDelta, specialDelta, support,
                    })),
                    basicReward: catalogQuestBasicReward(titles),
                    basicRemodelCost: remodelBasicCostResolver(ctx.state),
                };
                ledgerError = null;
            } catch (error) {
                ledgerError = String((error as Error)?.message ?? error);
            }
        }
        if (all.length && !ledgerError) await loadLedgerSources();
        drawLedger();

        // 新的餘額或分帳相關紀錄進來時，重讀餘額序列與分帳來源再重畫（活動清單與篩選不重建，§4.2）。
        // 餘額由 background、紀錄由面板投影寫入，與通知的先後不保證，所以稍等再讀。
        const REFRESH_PATHS = new Set([
            'api_port/port', 'api_get_member/material', 'api_req_nyukyo/start', 'api_req_nyukyo/speedchange',
            'api_req_mission/result', 'api_req_kousyou/createitem', 'api_req_kousyou/remodel_slot',
            'api_get_member/kdock', 'api_req_kousyou/createship_speedchange', 'api_req_quest/clearitemget',
            'api_req_member/itemuse', 'api_req_kaisou/remodeling', 'api_req_air_corps/supply',
        ]);
        let refreshTimer: ReturnType<typeof setTimeout> | undefined;
        ctx.onStateChange?.(paths => {
            if (!paths.some(path => REFRESH_PATHS.has(path))) return;
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(async () => {
                if (!el.isConnected) return;
                try {
                    all = normalizeSamples(await db.resources.orderBy('ts').toArray() as ResourceRow[]);
                } catch {
                    return;   // 讀不到就維持畫面上的舊資料，下次通知再試
                }
                if (all.length) await loadLedgerSources();
                if (el.isConnected) draw(true);
            }, 1500);
        });
    },
};
